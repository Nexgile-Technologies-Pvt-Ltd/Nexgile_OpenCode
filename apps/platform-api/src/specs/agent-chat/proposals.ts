/**
 * AGT-2.2: the proposals an Ask the agent turn makes through its Specs tools (`propose_document`, `propose_work_items`,
 * `propose_rename`, `propose_move`, `propose_delete`; apps/platform-api/src/mcp/tools/propose.ts), and what applying
 * the new kinds does (service.ts `applyProposal` calls it).
 *
 * - `addTurnProposal`: a tool adds its proposal to the turn's streaming answer, under the answer's row lock, as `p<n>`
 *   after the ones it holds (at most `AGENT_CHAT_LIMITS.proposalsPerMessage`). `finishTurn` keeps them and numbers a
 *   proposals block of the answer's text after them.
 * - `findProposalTarget`: the spec, project document, work item or comment a rename, move or delete names, in the chat's
 *   project, with the label the card and the confirmation show.
 * - Applying, always as the person who owns the chat and with their rights at that moment: a `document` creates the
 *   spec (its first document) or the project document with its starter text, then the agent's Markdown becomes one
 *   whole-block suggestion per top-level section at the document's end, source `agent` with the chat and answer as
 *   reference, so it is reviewed like any agent text; a knowledge note is created with the text as it is. A `rename`
 *   sets the title; a `move` sets a work item's parent, or a feature document's place in the feature tree (DOC-2.1);
 *   a `delete` deletes a spec or a project document (restorable 30 days), a work item, or a comment the person's agent
 *   made. KB-2: a `move` also files a knowledge file or folder of the project in a knowledge folder (or takes it out of
 *   every folder), with `knowledge.manage` and while `specs.knowledge_folders` is on. `move` and `delete` need `confirm: true` (service.ts, 409 `confirmation_required`). TST-2's `test_cases` makes Draft test cases (`createProposedTestCases`).
 *   WI-2's `work_item_changes` sets phases and cancels or merges items (`applyItemChanges`).
 */
import type { OrgTx } from '@nexgile/db'
import { AGENT_CHAT_LIMITS, criterionRef, TEST_LIMITS, type AgentChatApplied, type AgentChatDocumentType, type AgentChatNewChange, type AgentChatProposal, type AgentChatProposedTestCase, type AgentChatTakenBack, type AgentChatTarget, type AgentChatTargetType, type KnowledgeTreeRef, type SpecStarterTemplate } from '@nexgile/platform-client'
import type { SpecDocumentKind } from '@nexgile/spec-editor'
import { agentChatDocumentSections, type AgentChatPastProposal } from '@nexgile/shared/specs/agent-chat-prompt'
import { MAX_FEATURES_PER_SPEC } from '@nexgile/spec-model/features'
import { isNearlySameName } from '@nexgile/spec-model/new-change'
import { phaseOrderProblems, phaseOrderProblemText } from '@nexgile/spec-model/phase-order'
import { designStartFor, projectDocNameOf } from '@nexgile/spec-model/project-docs'
import { starterTitleOnly } from '@nexgile/spec-model/starter-documents'
import type { SpecDocKind, SpecType } from '@nexgile/spec-model/types'
import { writingLanguageOf } from '@nexgile/spec-model/writing-language'
import { ApiError } from '../../http/errors.ts'
import { createNote, lockKnowledge, type KnowledgeContext } from '../../knowledge/files.ts'
import { moveInTree } from '../../knowledge/tree/place.ts'
import { knowledgeActionsAt } from '../../knowledge/authz.ts'
import { isFolderShown } from '../../knowledge/readers/folders.ts'
import type { ObjectsService } from '../../modules/storage/objects-service.ts'
import { allowedSpecsActions, findLiveProject, type SpecsAction, type SpecsActor, type SpecsCheck, type SpecsTarget } from '../authz.ts'
import { deleteComment, type CommentsEnv } from '../comments.ts'
import { fitText } from '../fit-text.ts'
import type { CellByName } from '../config-tables/service.ts'
import { moveFeature } from '../feature-tree.ts'
import type { WithFlags } from '../flags/stored.ts'
import { setSpecFeatures, specFeatures } from '../features.ts'
import { placeAtPath, specNamed } from '../folders/for-agent.ts'
import { checkNamedSources, codeSource, conclusionSource, sourcesByPart, writtenSource, type CheckedSource, type NamedSource, type SourceOfText, type TakenLineRef } from '../requirement-sources.ts'
import { takenLinesOf } from '../taken/store.ts'
import { codeRepositories } from '../rule-evidence/check.ts'
import type { CheckedCode } from '../rule-evidence/rows.ts'
import { createProjectDoc, deleteProjectDoc, startOfProjectDoc, updateProjectDoc, type CreateProjectDocInput } from '../project-docs.ts'
import { updateAndName, type RenamedPage } from '../name-in-text.ts'
import { getSpecBySlug } from '../reads.ts'
import { createSpec, deleteSpec, getSpecRow, updateSpec, type SpecsChangeActor, type SpecsContext } from '../store.ts'
import { wordingKey } from '../rule-certainty.ts'
import { createSummaryPage, SUMMARIES_FLAG } from '../summaries/service.ts'
import type { StoredSource } from '../summaries/sources.ts'
import { projectWritingStandard } from '../templates.ts'
import { createBlockSuggestion, type SuggestionActor, type SuggestionsEnv } from '../suggestions.ts'
import { readBug } from '../../testing/bug-store.ts'
import { linkBugCase } from '../../testing/regression.ts'
import { changeLineTests, linesOf, lockWording } from '../../testing/line-tests.ts'
import { draftableFeature, ruleName } from '../../testing/rule-drafts.ts'
import { linkDraftedRules } from '../../testing/rules.ts'
import { createTestCase, linksNow, setCriteriaWords, updateTestCase, type TestsActor, type TestsEnv } from '../../testing/service.ts'
import { readCase } from '../../testing/store.ts'
import { bulkUpdateWorkItems } from '../work-items/bulk.ts'
import { newDoneWhen, tooMuchDoneWhen, uuidArray } from '../work-items/rules.ts'
import { planItems, projectPhases } from '../work-items/planning.ts'
import { findItem, keyOf, lockItems, readItem } from '../work-items/records.ts'
import { addComment, cancelWorkItem, deleteWorkItem, updateWorkItem, type WorkItemActor, type WorkItemsContext } from '../work-items/service.ts'
import { createPhase } from '../work-items/views.ts'
import { criteriaNow, draftedKeys, rewordedSince } from './drafted-from.ts'
import { isAboutNewChange, openChange, openFeature } from './new-change.ts'
import { eachSpecOnce, inFolders } from './planned-specs.ts'
import type { CardUndo, ItemBefore } from './take-back.ts'
import { readMessage, readMessages, type AgentChatMessageRow } from './store.ts'
import { pageWithText, partsOfNewText, type PageText, type TakenPage } from './with-text.ts'

/** A proposal as a tool makes it: the answer gives it its id, and it is not applied yet. */
export type NewAgentChatProposal = AgentChatProposal extends infer P ? (P extends AgentChatProposal ? Omit<P, 'id' | 'applied'> : never) : never

/**
 * TRC-1: a source of a proposed document as the answer keeps it: its place in the proposed text, and what the agent
 * named. The quote is a file's own words, so it stays on the server (`shownProposals`): the person may lose the right to
 * read that file. It is checked again as the person when they press Create. REG-4: an assumption is kept by its key.
 * DBR-2: a value of a configuration table is kept as it was named, with its table, row and column. WHL-7: words of the project itself are
 * kept with who said them, for the answers of a chat are read by nobody but the person of the chat.
 * DPH-8: a line of a picture or of notes by its number in the chat.
 */
export type ProposalSource = ProposalPlace & ({ written: ProposalWritten } | { fileId: string; section?: string; quote: string } | { ticket: string; comment?: number; quote: string } | { point: string; decided?: true } | { cell: CellByName } | { code: ProposalCode } | { concluded: string } | { taken: TakenLineRef })

interface ProposalPlace {
  anchor: string
  anchorText: string
}

/**
 * RUL-1: lines of code that were compared with their file when the text was proposed. A commit never changes, so they
 * are not read again when the person presses Create: only whether their repository is still connected is looked at.
 */
export type ProposalCode = Omit<CheckedCode, 'checkedAt'> & { checkedAt: string | null }

/** WHL-7: words of the project's description, of a product page or of an answer in Get started, found there when the text was proposed. */
export interface ProposalWritten {
  /** What it is called; `by`, `at`: who said it, and when (answers only). */
  name: string | null
  headings: string[]
  quote: string
  by: string | null
  at: string | null
}
export const writtenOf = (c: CheckedSource): ProposalWritten => ({ name: c.label, headings: c.headingPath, quote: c.quote ?? '', by: c.said?.by ?? null, at: c.said?.at.toISOString() ?? null })

/** PGE-7: what Create keeps beside a one-page summary: what it rests on, as it was when the agent wrote it. */
export type OnePageProposal = NonNullable<Extract<AgentChatProposal, { kind: 'document' }>['onePage']> & { rests: StoredSource[]; comparedAt: string }

export type DocumentProposal = Omit<Extract<AgentChatProposal, { kind: 'document' }>, 'onePage'> & { sources?: ProposalSource[]; onePage?: OnePageProposal } & WithFlags
export type NewDocumentProposal = Omit<DocumentProposal, 'id' | 'applied'>
export type TestCasesProposal = Extract<AgentChatProposal, { kind: 'test_cases' }>
export type TargetProposal = Extract<AgentChatProposal, { kind: 'rename' | 'move' | 'delete' }>
export type ItemChangesProposal = Extract<AgentChatProposal, { kind: 'work_item_changes' }>

/** The number of an answer's next proposal, `p<n>`: after the highest, as one that was replaced leaves a gap and a structure orders the others. */
export const nextProposalNumber = (proposals: readonly Pick<AgentChatProposal, 'id'>[]): number => Math.max(0, ...proposals.map((p) => Number(p.id.slice(1)))) + 1

/** Two proposals of one document: the second would be refused once the first is created. */
const isSameDocument = (a: NewAgentChatProposal, b: NewAgentChatProposal): boolean =>
  a.kind === 'document' && b.kind === 'document' && a.documentType === b.documentType && a.documentType !== 'spec' && (a.name ?? a.title) === (b.name ?? b.title)

/** The page that is there and that a card of a new change offers. */
const pageOfChange = (change: AgentChatNewChange): string | null => change.existing?.specId ?? change.page?.documentId ?? null

/**
 * HLP-2: the answer to a new change has one card for it: the one that comes later is the corrected one. Any other answer may
 * propose several pages, such as one for each part of the files that a person brought: there only one of nearly the same name, or
 * of the same page that is there, takes the place of the earlier one.
 */
const isSameChange = (a: NewAgentChatProposal, b: NewAgentChatProposal, oneCard: boolean): boolean =>
  a.kind === 'document' && b.kind === 'document' && a.change !== undefined && b.change !== undefined &&
  (oneCard || (pageOfChange(a.change) !== null || pageOfChange(b.change) !== null ? pageOfChange(a.change) === pageOfChange(b.change) : isNearlySameName(a.title, b.title)))

/** Whether a streaming answer is the one to a new change, or to what the agent asked about it. */
async function isAnswerToNewChange(tx: OrgTx, answer: Pick<AgentChatMessageRow, 'id' | 'chatId'>): Promise<boolean> {
  const messages = await readMessages(tx, answer.chatId)
  const question = messages.slice(0, messages.findIndex((m) => m.id === answer.id)).findLast((m) => m.role === 'person')
  return question !== undefined && isAboutNewChange(messages, question)
}

/** DOC-7: an answer proposes one structure: one it proposes again is the corrected one. */
const isSameStructure = (a: NewAgentChatProposal, b: NewAgentChatProposal): boolean => a.kind === 'structure' && b.kind === 'structure'

/**
 * Adds a proposal to the turn's answer while it streams (its row locked): `p<n>` after the ones it holds. A document that
 * the answer proposes again replaces its earlier proposal, so the person never has two of one name to choose from, and a
 * spec that a structure plans and a card of its own writes is on that card alone (DOC-7, `eachSpecOnce`). `folders` are the
 * folders that a structure gives to the answer's other cards. `instead`: the card that this one is by now (a page with its next piece, TIM-1): it
 * keeps its id and its place. 403
 * `forbidden` once the answer ended; 422 `limit_reached` past `AGENT_CHAT_LIMITS.proposalsPerMessage`.
 */
export async function addTurnProposal(tx: OrgTx, messageId: string, proposal: NewAgentChatProposal, folders: ReadonlyMap<string, string[]> = new Map(), instead?: string): Promise<AgentChatProposal> {
  const message = await readMessage(tx, messageId, { lock: true })
  if (!message || message.role !== 'agent' || message.status !== 'streaming') throw new ApiError('forbidden', 'This answer has ended; nothing more can be proposed from it.')
  const max = AGENT_CHAT_LIMITS.proposalsPerMessage
  const oneCard = proposal.kind === 'document' && proposal.change !== undefined && message.proposals.length > 0 && (await isAnswerToNewChange(tx, message))
  const at = instead === undefined ? -1 : message.proposals.findIndex((p) => p.id === instead && p.applied === null)
  const kept = message.proposals.filter((p, i) => i !== at && !isSameDocument(p, proposal) && !isSameChange(p, proposal, oneCard) && !isSameStructure(p, proposal))
  if (kept.length >= max) {
    throw new ApiError('limit_reached', `An answer carries at most ${max} proposals: say what else you would change in the answer instead.`, { details: { limit: 'proposals_per_message', max } })
  }
  const made = { ...proposal, id: at < 0 ? `p${nextProposalNumber(message.proposals)}` : instead, applied: null } as AgentChatProposal
  const place = at < 0 ? kept.length : kept.filter((p) => message.proposals.indexOf(p) < at).length
  await tx.named('specs.agent_chat.proposal_add')`
    update spec_agent_chat_messages set proposals = ${JSON.stringify(eachSpecOnce(inFolders([...kept.slice(0, place), made, ...kept.slice(place)], folders)))}::text::jsonb where id = ${messageId} and org_id = ${tx.orgId}`
  return made
}

/**
 * GRN-5.2: the answer's proposals once `renamed` is applied: every other rename, move or delete that names the same
 * item (as its target, or a move's `to`, `before` or `after`) names it by its new title, so a reorganisation's move
 * applied after its rename asks about the feature as it is called now. A work item keeps its key before the title.
 */
export function relabelRenamed(proposals: readonly AgentChatProposal[], renamed: Extract<AgentChatProposal, { kind: 'rename' }>): AgentChatProposal[] {
  const { type, id } = renamed.target
  const title = renamed.title
  const relabel = <T extends AgentChatTarget | null | undefined>(t: T): T => {
    if (!t || t.type !== type || t.id !== id) return t
    const label = type === 'work_item' ? `${t.label.split(' ')[0]} ${title}` : title
    return { ...t, label: cutLabel(label) }
  }
  return proposals.map((p) => {
    if (p.id === renamed.id) return p
    if (p.kind === 'rename' || p.kind === 'delete') return { ...p, target: relabel(p.target) }
    if (p.kind === 'move') {
      const moved = { ...p, target: relabel(p.target), to: relabel(p.to) }
      if (p.before) moved.before = relabel(p.before)
      if (p.after) moved.after = relabel(p.after)
      return moved
    }
    return p
  })
}

// ── what a proposal names ───────────────────────────────────────────────────

const cutLabel = (text: string, max: number = AGENT_CHAT_LIMITS.targetLabelChars): string => {
  const one = text.replace(/\s+/g, ' ').trim()
  return one.length <= max ? one : `${fitText(one, max - 1)}…`
}

/** Whether another live document of the project has the title of `d`. */
export const isTwin = (tx: OrgTx) => tx.fragment`(d.spec_id is null and exists (
  select 1 from spec_documents o
  where o.org_id = d.org_id and o.project_id = d.project_id and o.spec_id is null and o.id <> d.id and o.deleted_at is null and o.retired_at is null and lower(btrim(o.title)) = lower(btrim(d.title))))`

/** How a card names a document in at most `max` letters: by its title, and by its short name too where two have that title, "Basket (basket-2)". A person says yes to what stands there. */
export function documentLabel({ title, name, isTwin }: { title: string; name: string | null; isTwin: boolean }, max: number): string {
  const tell = isTwin && name ? ` (${name})` : ''
  return cutLabel(title, max - tell.length) + tell
}

/** How a tool names a target: a spec by slug or id, a project document or a comment by id, a work item by key or id. */
export type TargetRef =
  | { type: 'spec'; ref: string }
  | { type: 'document'; id: string }
  | { type: 'work_item'; ref: string }
  | { type: 'comment'; id: string }
  | { type: 'knowledge_file'; id: string }
  | { type: 'knowledge_folder'; id: string }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** A comment a person's chat agent made, with its document; only those are deleted from a chat. */
interface AgentCommentRow {
  id: string
  projectId: string
  documentId: string
  body: string
}

async function agentComment(tx: OrgTx, commentId: string, userId: string): Promise<AgentCommentRow | null> {
  if (!UUID.test(commentId)) return null
  const rows = await tx.named('specs.agent_chat.target_comment')<AgentCommentRow>`
    select c.id, t.project_id as "projectId", t.document_id as "documentId", c.body
    from spec_comments c join spec_comment_threads t on t.id = c.thread_id and t.org_id = c.org_id
    join spec_documents d on d.id = t.document_id and d.org_id = t.org_id
    where c.org_id = ${tx.orgId} and c.id = ${commentId} and c.deleted_at is null and d.deleted_at is null
      and c.source = 'agent' and c.author_user_id = ${userId}`
  return rows[0] ?? null
}

/**
 * The item `ref` names in `projectId` (null when it is not there, deleted, or another project's), with its label. A
 * document is a product, steering or system design document (a spec's documents go with their spec); a comment is one
 * that `userId`'s chat agent made.
 */
export async function findProposalTarget(tx: OrgTx, projectId: string, userId: string, ref: TargetRef): Promise<AgentChatTarget | null> {
  switch (ref.type) {
    case 'spec': {
      const row = UUID.test(ref.ref) ? await getSpecRow(tx, ref.ref) : await getSpecBySlug(tx, projectId, ref.ref)
      if (!row || row.projectId !== projectId || row.deletedAt) return null
      return { type: 'spec', id: row.id, label: cutLabel(row.title) }
    }
    case 'document': {
      if (!UUID.test(ref.id)) return null
      const rows = await tx.named('specs.agent_chat.target_document')<{ id: string; title: string; name: string | null; isTwin: boolean }>`
        select d.id, d.title, d.name, ${isTwin(tx)} as "isTwin" from spec_documents d
        where d.org_id = ${tx.orgId} and d.id = ${ref.id} and d.project_id = ${projectId} and d.spec_id is null and d.deleted_at is null`
      return rows[0] ? { type: 'document', id: rows[0].id, label: documentLabel(rows[0], AGENT_CHAT_LIMITS.targetLabelChars) } : null
    }
    case 'work_item': {
      const loc = await findItem(tx, ref.ref)
      if (!loc || loc.projectId !== projectId) return null
      const rows = await tx.named('specs.agent_chat.target_item')<{ title: string; number: number; projectKey: string }>`
        select w.title, w.number, p.key as "projectKey" from work_items w join spec_projects p on p.id = w.project_id and p.org_id = w.org_id
        where w.org_id = ${tx.orgId} and w.id = ${loc.id}`
      const row = rows[0]
      return row ? { type: 'work_item', id: loc.id, label: cutLabel(`${keyOf(row)} ${row.title}`) } : null
    }
    case 'comment': {
      const row = await agentComment(tx, ref.id, userId)
      if (!row || row.projectId !== projectId) return null
      return { type: 'comment', id: row.id, label: cutLabel(row.body) || '…' }
    }
    case 'knowledge_file': {
      // KB-2: a live knowledge file or note of the project (not the organisation's own)
      if (!UUID.test(ref.id)) return null
      const rows = await tx.named('specs.agent_chat.target_knowledge_file')<{ id: string; name: string }>`
        select id, name from knowledge_files where org_id = ${tx.orgId} and id = ${ref.id} and project_id = ${projectId} and status <> 'deleted'`
      return rows[0] ? { type: 'knowledge_file', id: rows[0].id, label: cutLabel(rows[0].name) } : null
    }
    case 'knowledge_folder': {
      if (!UUID.test(ref.id)) return null
      const rows = await tx.named('specs.agent_chat.target_knowledge_folder')<{ id: string; name: string }>`
        select id, name from knowledge_folders where org_id = ${tx.orgId} and id = ${ref.id} and project_id = ${projectId}`
      return rows[0] && (await isFolderShown(tx, rows[0].id, projectId)) ? { type: 'knowledge_folder', id: rows[0].id, label: cutLabel(rows[0].name) } : null
    }
  }
}

/** KNW-2: how the tree of the project's knowledge names it. */
export const knowledgeRef = ({ type, id }: Pick<AgentChatTarget, 'type' | 'id'>): KnowledgeTreeRef => (type === 'knowledge_folder' ? { folderId: id } : { fileId: id })

/** KB-2: a knowledge file or folder, which a proposal only moves (with `knowledge.manage`, not a Specs right). */
export const isKnowledgeTarget = (target: Pick<AgentChatTarget, 'type'>): target is AgentChatTarget & { type: 'knowledge_file' | 'knowledge_folder' } =>
  target.type === 'knowledge_file' || target.type === 'knowledge_folder'

/** DOC-2.1: true for a live feature document (the only document a move takes). */
export async function isFeatureDocument(tx: OrgTx, id: string): Promise<boolean> {
  const rows = await tx.named('specs.agent_chat.target_feature')<{ id: string }>`
    select id from spec_documents where org_id = ${tx.orgId} and id = ${id} and kind = 'feature' and spec_id is null and deleted_at is null and retired_at is null`
  return rows.length > 0
}

/** The right a proposal's change needs, and on what: what its route checks. */
export function rightOf(kind: 'rename' | 'move' | 'delete', target: Pick<AgentChatTarget, 'type' | 'id'>, projectId: string): { action: SpecsAction; on: SpecsTarget } | null {
  const t: AgentChatTargetType = target.type
  // KB-2: knowledge is moved with knowledge.manage (`applyKnowledgeMove`), never renamed or deleted from a chat
  if (t === 'knowledge_file' || t === 'knowledge_folder') return null
  if (kind === 'rename') {
    if (t === 'spec') return { action: 'document.edit', on: { projectId, specId: target.id } }
    if (t === 'document') return { action: 'document.edit', on: { projectId, documentId: target.id } }
    if (t === 'work_item') return { action: 'workItem.write', on: { projectId } }
    return null
  }
  // DOC-2.1: a feature document moves in the feature tree (the route's right); applying refuses any other document
  if (kind === 'move') return t === 'work_item' ? { action: 'workItem.write', on: { projectId } } : t === 'document' ? { action: 'document.edit', on: { projectId, documentId: target.id } } : null
  if (t === 'spec') return { action: 'spec.delete', on: { projectId, specId: target.id } }
  if (t === 'document') return { action: 'spec.delete', on: { projectId, documentId: target.id } }
  if (t === 'work_item') return { action: 'workItem.delete', on: { projectId } }
  // a comment: only its author's (the person whose agent made it, checked by findProposalTarget), while they may still
  // comment there: a Viewer's chat proposes nothing
  return { action: 'document.comment', on: { projectId } }
}

/** Whether a knowledge note may be made in the project by `userId` (SAG-02's `knowledge.manage`). */
export async function mayManageKnowledge(tx: OrgTx, userId: string, projectId: string): Promise<boolean> {
  return Boolean((await knowledgeActionsAt(tx, userId, projectId))?.has('knowledge.manage'))
}

/** GRN-1.3: the project's phase named `name` (case aside), or null. */
export async function phaseNamed(tx: OrgTx, projectId: string, name: string): Promise<{ id: string; name: string } | null> {
  const rows = await tx.named('specs.agent_chat.phase_named')<{ id: string; name: string }>`
    select id, name from spec_project_phases where org_id = ${tx.orgId} and project_id = ${projectId} and lower(name) = lower(${name.trim()}) limit 1`
  return rows[0] ?? null
}

/**
 * GRN-1.3: the one person `who` names (their email, or their name, case aside) among the organisation's members who
 * may take work items in the project (`workItem.write`, as an assignee must); `none` or `ambiguous` otherwise. A name
 * nobody has whole is found by its words: "Aiko Tanaka", or "Aiko", is the one member named "Aiko Tanaka 田中愛子",
 * as an agent or a person shortens it. `me` is the person who asks (`askedBy`), as in the filters of the read tools.
 */
export async function assigneeNamed(tx: OrgTx, projectId: string, who: string, askedBy: string): Promise<{ id: string; name: string } | 'none' | 'ambiguous'> {
  const project = await findLiveProject(tx, projectId)
  if (!project) return 'none'
  const named = await tx.named('specs.agent_chat.assignee_named')<{ id: string; name: string }>`
    select u.id::text as id, coalesce(nullif(u.display_name, ''), u.primary_email) as name
    from memberships m join users u on u.id = m.user_id
    where m.org_id = ${tx.orgId}
      and case when lower(${who.trim()}) = 'me' then u.id = ${askedBy}::uuid else lower(u.primary_email) = lower(${who.trim()}) or lower(u.display_name) = lower(${who.trim()}) end
    order by u.id
    limit 5`
  const words = who.trim().toLowerCase().split(/\s+/)
  const rows =
    named.length > 0 || words[0] === ''
      ? named
      : await tx.named('specs.agent_chat.assignee_named_in_part')<{ id: string; name: string }>`
          select u.id::text as id, u.display_name as name
          from memberships m join users u on u.id = m.user_id
          where m.org_id = ${tx.orgId} and regexp_split_to_array(lower(btrim(u.display_name)), '[[:space:]]+') @> string_to_array(${words.join(' ')}, ' ')
          order by u.id
          limit 50`
  const may: Array<{ id: string; name: string }> = []
  for (const r of rows) if ((await allowedSpecsActions(tx, { userId: r.id }, project)).allowed.includes('workItem.write')) may.push(r)
  return may.length === 1 ? may[0]! : may.length === 0 ? 'none' : 'ambiguous'
}

/** Whether a live knowledge file or note of the project has `name`. */
export async function knowledgeNameTaken(tx: OrgTx, projectId: string, name: string): Promise<boolean> {
  // a name is taken by any file, also by one this person may not read: making the note would be refused then
  const rows = await tx.readFilesAs('platform', () => tx.named('specs.agent_chat.note_name')`
    select 1 from knowledge_files where org_id = ${tx.orgId} and project_id = ${projectId}::uuid and name = ${name} and status <> 'deleted'`)
  return rows.length > 0
}

// ── applying ────────────────────────────────────────────────────────────────

/** What applying needs besides the chat: the person's request contexts and the services the changes go through. */
export interface ProposalServices {
  checkSpecs: SpecsCheck
  specs: SpecsContext
  workItems: WorkItemsContext
  suggestions: SuggestionsEnv
  comments?: CommentsEnv
  /** DOC-7: the kill switch `specs.folders`. */
  foldersEnabled?: (ctx: { orgId: string; userId: string }) => boolean
  /** PGE-7: the kill switch `specs.one_page_summaries`. */
  summariesEnabled?: (ctx: { orgId: string; userId: string }) => boolean
  /** HLP-2: a template that is not the usual one can be turned off for an organisation. */
  templateOn?: (ctx: { orgId: string; userId: string }, template: SpecStarterTemplate) => boolean
  /** DPH-7: the rollout switch `specs.full_depth`: a feature has one page. */
  fullDepth?: (ctx: { orgId: string; userId: string }) => boolean
  knowledge?: {
    objects: ObjectsService
    context: KnowledgeContext
    enabled: (ctx: { orgId: string; userId: string }) => boolean
    /** KB-2: the kill switch `specs.knowledge_folders`. */
    foldersEnabled: (ctx: { orgId: string; userId: string }) => boolean
    /**
     * KB-4: the kill switch `specs.knowledge_documents` (KB-3): while it is on, a note the agent proposed is made a
     * document of the Specs editor, as New note makes one, so that the agent can suggest changes to it later (a
     * decision log's next entries).
     */
    documentsEnabled?: (ctx: { orgId: string; userId: string }) => boolean
  }
}

/** The first document of a new spec, where the agent's text goes: the bug report, the design of design-first, else the requirements. */
export function firstDocumentKind(proposal: Pick<DocumentProposal, 'specType' | 'flow'>): SpecDocKind {
  if (proposal.specType === 'bugfix') return 'bugfix'
  return proposal.flow === 'design-first' ? 'design' : 'requirements'
}

/** What a proposed spec is made with: the document that the agent's text goes into starts with its title only (GRN-1.2), in the language of that text, else the project's (LNG-3). */
async function proposedSpec(tx: OrgTx, projectId: string, proposal: DocumentProposal): Promise<{ kind: SpecDocKind; type: SpecType; start: string }> {
  const kind = firstDocumentKind(proposal)
  const type = proposal.specType ?? 'feature'
  const language = writingLanguageOf({ kind, markdown: proposal.markdown }, [], (await projectWritingStandard(tx, projectId)).language)
  return { kind, type, start: starterTitleOnly(kind, proposal.title, type, language) }
}

/** What a proposed project document is made with, without the text of the agent. */
async function proposedProjectDoc(tx: OrgTx, projectId: string, proposal: DocumentProposal): Promise<CreateProjectDocInput> {
  const { documentType, title } = proposal
  const name = proposal.name ?? ''
  if (documentType === 'system_design') {
    const featureId = await featureOfProposedDesign(tx, projectId, proposal)
    const scope = featureId ? 'feature' : (proposal.scope ?? 'overview')
    const hasSections = agentChatDocumentSections(proposal.markdown).length > 0
    return { kind: 'system_design', name, title, scope, ...(featureId ? { featureId } : {}), ...(hasSections ? { compose: (start: string) => designStartFor(scope, start, proposal.markdown) } : {}) }
  }
  // GRN-1.2: a feature document gets its sections from the proposal, not twice; so does a design
  if (documentType === 'feature') return { kind: 'feature', name, title, titleOnly: true }
  if (documentType === 'product' || documentType === 'steering') return { kind: documentType, name, title }
  throw new Error(`a ${documentType} is no document of the project`)
}

/** BIG-2: the page that **Create** makes of a proposal, as it would be now. Nothing is made and nothing is locked. */
export async function pageOfProposal(tx: OrgTx, ctx: SpecsContext, projectId: string, proposal: DocumentProposal): Promise<PageText & { kind: SpecDocumentKind }> {
  if (proposal.documentType === 'spec') {
    const { kind, start } = await proposedSpec(tx, projectId, proposal)
    return { kind, ...pageWithText(start, proposal.markdown, kind) }
  }
  const input = await proposedProjectDoc(tx, projectId, proposal)
  return { kind: input.kind, ...pageWithText(await startOfProjectDoc(tx, ctx, projectId, input), proposal.markdown, input.kind) }
}

/**
 * A `document` proposal's spec or project document, created as the person in the caller's transaction (with the
 * proposal's mark). BIG-2: with `page` it has the agent's text at once; without it the suggestions follow in
 * `suggestSections`, each in its own server change. `answer` is every proposal of the same answer (for a feature's
 * children created before it).
 */
export async function createProposedDocument(
  tx: OrgTx,
  s: ProposalServices,
  person: SpecsChangeActor,
  projectId: string,
  given: DocumentProposal,
  answer: readonly AgentChatProposal[] = [],
  page?: TakenPage,
): Promise<NonNullable<AgentChatApplied['created']>> {
  let proposal = given
  if (proposal.change && proposal.documentType !== 'feature') return openChange(tx, s, person, projectId, { ...proposal, change: proposal.change })
  if (proposal.change) {
    const { there, ...made } = await openFeature(tx, s, person, projectId, { ...proposal, change: proposal.change })
    if (there) return there
    proposal = { ...proposal, ...made }
  }
  if (proposal.documentType === 'spec') {
    await s.checkSpecs(tx, person, 'spec.create', { projectId })
    // DOC-7: made since from a structure that planned it, or by somebody: a second one would be beside it under `<name>-2`
    if (await specNamed(tx, projectId, proposal.title)) {
      throw new ApiError('conflict', 'The project has a spec of this name since the agent proposed it. Ask the agent to write its text there.', { details: { reason: 'spec_exists' } })
    }
    const { kind, type, start } = await proposedSpec(tx, projectId, proposal)
    const markdown = agentChatDocumentSections(proposal.markdown).length > 0 ? { markdown: { [kind]: start } } : {}
    const { spec, documents } = await createSpec(tx, s.specs, person, projectId, { name: proposal.title, type, ...(proposal.flow ? { flow: proposal.flow } : {}), ...markdown, ...(page ? { written: { ...page, kind } } : {}) })
    const doc = documents.find((d) => d.kind === kind) ?? documents[0]
    if (!doc) throw new Error('createSpec made no document')
    if (proposal.feature) await changesFeature(tx, s, person, spec.id, proposal.feature.id)
    else if (type === 'feature') {
      // the feature of the same name is what this spec changes: without the link its document was never brought up to date
      // when the spec is finished, though the document says so ("the requirements come from its spec")
      const named = await tx.named('specs.agent_chat.spec_feature')<{ id: string; isTitled: boolean }>`
        select id, lower(title) = lower(${proposal.title.trim()}) as "isTitled" from spec_documents
        where org_id = ${tx.orgId} and project_id = ${projectId} and spec_id is null and kind = 'feature' and deleted_at is null and retired_at is null
          and (lower(title) = lower(${proposal.title.trim()}) or name = ${projectDocNameOf(proposal.title)})
        order by "isTitled" desc, created_at, id
        limit 20`
      // of two features with this title it is the one of this answer; else nobody said which one is meant, and a person chooses on the page of the spec
      const titled = named.filter((f) => f.isTitled)
      const own = titled.filter((f) => answer.some((p) => p.kind === 'document' && p.applied?.created?.id === f.id))
      const feature = [own, titled].find((some) => some.length === 1)?.[0] ?? (titled.length === 0 ? named[0] : undefined)
      if (feature) await setSpecFeatures(tx, s.specs, person, spec.id, [feature.id])
    }
    if (proposal.folder) await inFolder(tx, s, person, projectId, proposal.folder, { kind: 'spec', id: spec.id })
    return { type: 'spec', id: doc.id, specId: spec.id, specSlug: spec.slug, name: null }
  }
  if (proposal.documentType === 'note') throw new Error('a note is made by createProposedNote')
  await s.checkSpecs(tx, person, 'spec.create', { projectId })
  if (proposal.onePage) {
    const who = { orgId: tx.orgId, userId: person.userId }
    if (!s.summariesEnabled?.(who)) throw new ApiError('feature_disabled', 'One-page summaries are turned off for now.', { details: { flag: SUMMARIES_FLAG } })
    const { of: about, rests, comparedAt } = proposal.onePage
    const page = await createSummaryPage(tx, s.specs, { folders: s.foldersEnabled?.(who) ?? false }, person, projectId, { title: proposal.title, markdown: proposal.markdown, about, sources: rests, comparedAt: new Date(comparedAt) })
    return { type: 'product', id: page.id, specId: null, specSlug: null, name: page.name }
  }
  const name = proposal.name ?? ''
  const doc = await createProjectDoc(tx, s.specs, person, projectId, await proposedProjectDoc(tx, projectId, proposal), page)
  if (proposal.documentType === 'feature' && proposal.parent) {
    // BRN-1.2: under the feature of that name when the project has it now (one proposed before and not created yet: the top)
    const [parent] = await tx.named('specs.agent_chat.feature_parent')<{ id: string }>`
      select id from spec_documents
      where org_id = ${tx.orgId} and project_id = ${projectId} and spec_id is null and kind = 'feature' and name = ${proposal.parent} and deleted_at is null and retired_at is null`
    if (parent) await placeUnder(tx, s, person, doc.id, parent.id)
  }
  if (proposal.documentType === 'feature') {
    // BRN-1.3: the answer's features proposed under this one and created before it move under it now, when they are
    // still at the top: an answer's proposals are in the order its tool calls ended, so Create may come child first
    const early = answer.filter((p) => p.kind === 'document' && p.id !== proposal.id && p.documentType === 'feature' && p.parent === name && p.applied?.created?.type === 'feature')
    await placeEarlyChildren(tx, s, person, projectId, early.map((p) => p.applied!.created!.id), doc.id)
    // MAP-4: and the answer's design of it, created before it, becomes its design
    const design = answer.find((p) => p.kind === 'document' && p.applied?.created?.type === 'system_design' && isDesignOf(p, { name, title: proposal.title }))
    if (design) await becomesDesignOf(tx, s, person, design.applied!.created!.id, doc.id)
    // and the answer's spec of the same name, created before it, changes it
    const sameTitle = (title: string) => title.trim().toLowerCase() === proposal.title.trim().toLowerCase() || projectDocNameOf(title) === name
    for (const p of answer) {
      const made = p.kind === 'document' && p.documentType === 'spec' && (p.specType ?? 'feature') === 'feature' && sameTitle(p.title) ? p.applied?.created : undefined
      if (made?.type !== 'spec' || !made.specId || !(await getSpecRow(tx, made.specId))) continue
      const linked = await specFeatures(tx, made.specId)
      if (linked.length < MAX_FEATURES_PER_SPEC) await setSpecFeatures(tx, s.specs, person, made.specId, [...linked.map((f) => f.id), doc.id])
    }
  }
  if (proposal.folder) await inFolder(tx, s, person, projectId, proposal.folder, { kind: 'document', id: doc.id })
  return { type: proposal.documentType, id: doc.id, specId: null, specSlug: null, name: doc.name }
}

/** DPH-7: the feature that the agent named: the spec stands under it as a change of it, unless the feature is gone by now. */
export async function changesFeature(tx: OrgTx, s: ProposalServices, person: SpecsChangeActor, specId: string, featureId: string): Promise<void> {
  const [changed] = await tx.named('specs.agent_chat.spec_changes')<{ id: string }>`
    select id from spec_documents where org_id = ${tx.orgId} and id = ${featureId}::uuid and spec_id is null and kind = 'feature' and deleted_at is null and retired_at is null`
  if (changed) await setSpecFeatures(tx, s.specs, person, specId, [changed.id])
}

type ProposedDesign = Pick<DocumentProposal, 'documentType' | 'scope' | 'name' | 'title'>

/**
 * Whether a proposed design is the one of this feature. Reverse engineering (its skill, step 7) writes one design for each feature of its
 * tree, which it calls `<name>-design` and "<title> design", of the scope Module: that is how the feature works inside (MAP-4).
 */
const isDesignOf = (design: ProposedDesign, feature: { name: string; title: string }): boolean =>
  design.documentType === 'system_design' && design.scope === 'module' && (design.name === `${feature.name}-design` || design.title.trim().toLowerCase() === `${feature.title.trim()} design`.toLowerCase())

/** The feature of the project that a proposed design is about, while that has no design yet: the one with its name, else the one with its title, when there is one alone. */
async function featureOfProposedDesign(tx: OrgTx, projectId: string, design: ProposedDesign): Promise<string | null> {
  if (design.scope !== 'module') return null
  const [feature, second] = await tx.named('specs.agent_chat.design_feature')<{ id: string; isNamed: boolean }>`
    select f.id, f.name || '-design' = ${design.name ?? ''} as "isNamed" from spec_documents f
    where f.org_id = ${tx.orgId} and f.project_id = ${projectId} and f.spec_id is null and f.kind = 'feature' and f.deleted_at is null and f.retired_at is null
      and (f.name || '-design' = ${design.name ?? ''} or lower(trim(f.title)) || ' design' = lower(${design.title.trim()}))
      and not exists (select 1 from spec_documents d where d.org_id = f.org_id and d.design_feature_id = f.id and d.deleted_at is null)
    order by "isNamed" desc, f.created_at, f.id
    limit 2`
  return feature && (feature.isNamed || !second) ? feature.id : null
}

/** A design that was created before its feature becomes the design of it; one that is gone, or that a person made something else of, stays as it is. */
export async function becomesDesignOf(tx: OrgTx, s: ProposalServices, person: SpecsChangeActor, designId: string, featureId: string): Promise<void> {
  const [design] = await tx.named('specs.agent_chat.early_design')<{ id: string }>`
    select id from spec_documents where org_id = ${tx.orgId} and id = ${designId} and kind = 'system_design' and design_scope = 'module' and deleted_at is null and retired_at is null`
  if (design) await updateProjectDoc(tx, s.specs, person, designId, { scope: 'feature', featureId })
}

/** DOC-7: into the folder the card names. While the folders are turned off the document is made all the same and stands in none. */
async function inFolder(tx: OrgTx, s: ProposalServices, person: SpecsChangeActor, projectId: string, folder: readonly string[], entry: { kind: 'spec' | 'document'; id: string }): Promise<void> {
  if (s.foldersEnabled?.({ orgId: tx.orgId, userId: person.userId })) await placeAtPath(tx, s.specs, person, projectId, folder, entry)
}

/** Features that were created before the one they go under move under it, those that are still at the top. */
export async function placeEarlyChildren(tx: OrgTx, s: ProposalServices, person: SpecsChangeActor, projectId: string, ids: readonly string[], parentId: string): Promise<void> {
  if (ids.length === 0) return
  const orphans = await tx.named('specs.agent_chat.feature_early_children')<{ id: string }>`
    select id from spec_documents
    where org_id = ${tx.orgId} and project_id = ${projectId} and id = any(${uuidArray(ids)}::uuid[]) and spec_id is null and kind = 'feature' and parent_id is null and deleted_at is null and retired_at is null`
  const top = new Set(orphans.map((o) => o.id))
  for (const id of ids) if (top.has(id)) await placeUnder(tx, s, person, id, parentId)
}

/** Moves a feature under `parentId` at the end of its children; a parent already at the deepest level leaves it where it is. */
async function placeUnder(tx: OrgTx, s: ProposalServices, person: SpecsChangeActor, featureId: string, parentId: string): Promise<void> {
  try {
    await moveFeature(tx, s.specs, person, featureId, { parentId })
  } catch (err) {
    if (!(err instanceof ApiError && err.code === 'tree_invalid')) throw err
  }
}

/**
 * What became of the chat's proposals, for the prompt of its next answer (`agentChatProposalStateLines`): those applied after `since`
 * (the person's last question), with what each made, those that they took back after it, with what stayed, and those of the latest
 * answer with proposals that nobody applied.
 */
export function proposalStates(
  answers: ReadonlyArray<{ proposals: readonly AgentChatProposal[] }>,
  since: Date,
): { applied: AgentChatPastProposal[]; waiting: AgentChatPastProposal[]; takenBack: AgentChatPastProposal[] } {
  const past = (p: AgentChatProposal): AgentChatPastProposal => ({ id: p.id, summary: p.summary, made: p.applied ? madeBy(p, p.applied) : [] })
  const latest = answers.findLast((m) => m.proposals.length > 0)
  return {
    applied: answers.flatMap((m) => m.proposals.filter((p) => p.applied && Date.parse(p.applied.at) > since.getTime()).map(past)),
    waiting: (latest?.proposals ?? []).filter((p) => !p.applied && !takenBackOf(p)).map(past),
    takenBack: answers.flatMap((m) =>
      m.proposals.flatMap((p) => {
        const back = takenBackOf(p)
        return back && Date.parse(back.at) > since.getTime() ? [{ id: p.id, summary: p.summary, made: back.stays.map((s) => ({ what: s.name, id: s.id })) }] : []
      }),
    ),
  }
}

/**
 * The key of the item that the `n`th of a card's items (from 1) is by now: the one that Create made of it, or the one that was there already.
 * `applied.workItems` holds only those that were made, so it is not in the order of the card once one was left out.
 */
export function proposedItemKey(proposal: AgentChatProposal | undefined, n: number): string | null {
  if (proposal?.kind !== 'work_items' || !proposal.applied) return null
  const made = [...(proposal.applied.workItems ?? [])]
  const left = [...(proposal.applied.duplicates ?? [])]
  let key: string | null = null
  for (const item of proposal.items.slice(0, n)) key = (left[0]?.title === item.title ? left.shift() : made.shift())?.key ?? null
  return n > proposal.items.length ? null : key
}

const takenBackOf = (p: AgentChatProposal): AgentChatTakenBack | null => ('takenBack' in p && !p.applied ? (p.takenBack ?? null) : null)

/** A new spec's id is its first document's (`AgentChatApplied.created`). */
const MADE_NAMES: Record<AgentChatDocumentType, string> = {
  spec: 'the first document of the spec',
  product: 'the product document',
  steering: 'the steering document',
  system_design: 'the system design document',
  note: 'the knowledge note',
  feature: 'the feature document',
}

/** What applying a proposal made, as the tools name it (a rename, a move, a delete and a change make nothing). */
function madeBy(proposal: AgentChatProposal, applied: AgentChatApplied): AgentChatPastProposal['made'] {
  const { created } = applied
  return [
    ...(created && proposal.kind === 'document' ? [{ what: `${MADE_NAMES[created.type]} "${proposal.title}"${created.name ? ` (name ${created.name})` : ''}`, id: created.id }] : []),
    ...(applied.workItems ?? []).map((i) => ({ what: `the work item ${i.key}`, id: i.id })),
    ...(applied.testCases ?? []).map((c) => ({ what: `the test case TC-${c.number}`, id: c.id })),
    ...(applied.structure?.specs ?? []).map((made) => ({ what: `the first document of the spec "${made.title}"`, id: made.documentId })),
    ...(applied.contract ? [{ what: `the API contract "${applied.contract.name}"`, id: applied.contract.id }] : []),
  ]
}

/**
 * A `document` proposal's knowledge note: its own transactions (PLT-17's server upload). 409 `name_taken` for a name in
 * use. DSI-6: personal data the organisation's policy asks about or masks is hidden in it; what it refuses is 422.
 */
export async function createProposedNote(s: ProposalServices, db: Parameters<typeof createNote>[0], person: SpecsChangeActor, orgId: string, projectId: string, proposal: DocumentProposal): Promise<NonNullable<AgentChatApplied['created']>> {
  if (!s.knowledge) throw new ApiError('unavailable', 'Knowledge files are not available here.')
  const name = proposal.name ?? proposal.title
  const documents = s.knowledge.documentsEnabled?.({ orgId, userId: person.userId }) ?? false
  const file = await createNote(db, s.knowledge.context, s.knowledge.objects, { userId: person.userId, ...(person.meta ? { meta: person.meta } : {}) }, { orgId, projectId, name, markdown: proposal.markdown, documents, personalData: { hide: true } }, { onlyNew: true })
  return { type: 'note', id: file.id, specId: null, specSlug: null, name: file.name }
}

/** Whether the sources of this kind are in use for somebody (`specs.requirement_sources` and the switch of each kind). */
export type SourceInUse = (source: ProposalSource) => boolean

/**
 * TRC-1: the sources of proposed documents, checked again as the person who presses Create, or looks at them: a file changed or
 * deleted since, or no longer theirs to open, is left out (`lost`). Each file is read once for all of them.
 */
export async function sourcesOfProposals(tx: OrgTx, userId: string, projectId: string, proposals: ReadonlyArray<Pick<DocumentProposal, 'sources'>>, isInUse: SourceInUse = () => true): Promise<Array<{ sources: SourceOfText[]; lost: ProposalSource[] }>> {
  const named = proposals.map((p) => (p.sources ?? []).filter(isInUse))
  const files: NamedSource[] = named.flat().flatMap((s): NamedSource[] => ('code' in s || 'concluded' in s || 'written' in s ? [] : 'point' in s ? [{ anchor: s.anchor, point: s.point, decided: s.decided }] : 'cell' in s ? [{ anchor: s.anchor, cell: s.cell }] : 'taken' in s ? [{ anchor: s.anchor, taken: s.taken }] : 'ticket' in s ? [{ anchor: s.anchor, ticket: s.ticket, comment: s.comment, quote: s.quote }] : [{ anchor: s.anchor, fileId: s.fileId, quote: s.quote, ...(s.section ? { section: s.section } : {}) }]))
  const { checked } = files.length > 0 ? await checkNamedSources(tx, { userId }, projectId, files, takenLinesOf(tx, { userId }, projectId)) : { checked: [] }
  const connected = named.some((list) => list.some((s) => 'code' in s)) ? new Set((await codeRepositories(tx, projectId)).map((r) => r.id)) : new Set<string>()
  let file = 0
  return named.map((list) => {
    const lost: ProposalSource[] = []
    const sources = list.flatMap((s) => {
      const found = 'code' in s ? codeProposed(s.code, connected) : 'concluded' in s ? conclusionSource(s.concluded) : 'written' in s ? writtenSource({ ...s.written, at: s.written.at === null ? null : new Date(s.written.at) }) : checked[file++]
      if (!found) lost.push(s)
      return found ? [{ anchor: { id: s.anchor, text: s.anchorText }, checked: found }] : []
    })
    return { sources, lost }
  })
}

/** The sources of one of them, and how many are left out. */
export async function proposalSources(tx: OrgTx, userId: string, projectId: string, proposal: Pick<DocumentProposal, 'sources'>, isInUse?: SourceInUse): Promise<{ sources: SourceOfText[]; left: number }> {
  const [found] = await sourcesOfProposals(tx, userId, projectId, [proposal], isInUse)
  return { sources: found!.sources, left: found!.lost.length }
}

/** Proposed lines of code as a source; null once their repository is not connected any more. */
const codeProposed = (code: ProposalCode, connected: ReadonlySet<string>): CheckedSource | null =>
  code.repositoryId !== null && connected.has(code.repositoryId) ? codeSource({ ...code, checkedAt: code.checkedAt === null ? null : new Date(code.checkedAt) }) : null

/**
 * The agent's Markdown as suggestions in the new document: one whole-block insert per top-level section, at the end of
 * the document in order, as the person's chat agent; in a requirements document each of several requirements is one. A section that cannot be placed is skipped; a refusal of the
 * suggestions service (a limit, a pause, the kill switch, the document gone) skips the rest. TRC-1: `sources` of the
 * text go with the section that holds their place (`kind`: the document's); `sourcesLeft` counts those that did not.
 * `keepTitle`: the document is empty, so the title the text begins with goes into it too.
 */
export async function suggestSections(
  suggestions: SuggestionsEnv,
  actor: SuggestionActor,
  orgId: string,
  documentId: string,
  markdown: string,
  log: (reason: string) => void,
  named: { kind: SpecDocumentKind; sources: readonly SourceOfText[] } | null = null,
  options: { keepTitle?: boolean } = {},
): Promise<{ ids: string[]; skipped: number; sourcesLeft: number }> {
  const sections = partsOfNewText(markdown, named?.kind, options)
  const sources = named && named.sources.length > 0 ? sourcesByPart(named.sources, sections, named.kind) : null
  const ids: string[] = []
  let skipped = 0
  let kept = 0
  for (const [i, section] of sections.entries()) {
    try {
      const out = await createBlockSuggestion(suggestions, actor, orgId, documentId, { place: (doc) => ({ from: doc.content.size, to: doc.content.size, markdown: section }), sources: sources?.of(i) })
      if ('row' in out) {
        ids.push(out.row.id)
        kept += out.sources.filter((source) => 'id' in source || source.problem === 'already_there').length
      } else skipped++
    } catch (err) {
      log(err instanceof ApiError ? err.code : 'error')
      skipped += sections.length - i
      break
    }
  }
  return { ids, skipped, sourcesLeft: (named?.sources.length ?? 0) - kept }
}

/**
 * A `rename` or `delete` is about the thing as its card shows it. One that somebody gave another name meanwhile is not what the
 * agent looked at: 409 `conflict` (`renamed`, with the name now), so the colleague's name is neither replaced nor deleted unseen
 * (a rename to the name it has by now is done already). A work item is deleted for good, so any change of it since refuses that
 * (409 `version_conflict`, as a plan's changes), and so do other words of a comment (409 `stale`). An answer's own rename gives its other cards the new name (`relabelRenamed`).
 */
export async function refuseChangedTarget(tx: OrgTx, userId: string, projectId: string, proposal: TargetProposal): Promise<void> {
  if (proposal.kind === 'move') return
  const { target } = proposal
  const now = await findProposalTarget(tx, projectId, userId, target.type === 'spec' || target.type === 'work_item' ? { type: target.type, ref: target.id } : { type: target.type, id: target.id })
  if (!now) return
  if (target.type === 'comment' && now.label !== target.label) throw new ApiError('stale', 'The comment says something else by now: nothing was deleted. Ask the agent again.')
  const key = target.type === 'work_item' ? now.label.split(' ')[0]! : null
  const name = key === null ? now.label : now.label.slice(key.length + 1)
  if (now.label !== target.label && !(proposal.kind === 'rename' && now.label === cutLabel(key === null ? proposal.title : `${key} ${proposal.title}`))) {
    throw new ApiError('conflict', `It is called "${name}" by now: nothing was changed. Ask the agent again.`, { details: { reason: 'renamed', name } })
  }
  if (key === null || proposal.kind !== 'delete' || proposal.version === undefined) return
  const row = await readItem(tx, target.id)
  if (row && row.version !== proposal.version) throw new ApiError('version_conflict', `${key} changed since this proposal: nothing was deleted. Ask the agent to look at it again.`, { details: { item: key, version: row.version } })
}

/**
 * A `rename`, `move` or `delete` of a spec, project document or work item, as the person, in the caller's transaction
 * (with the proposal's mark). A comment's delete is `deleteProposedComment`'s (its own transaction). Answers with the
 * pages that have another name now: their text follows after the transaction (`namesInText`).
 */
export async function applyTargetChange(tx: OrgTx, s: ProposalServices, person: SpecsChangeActor & SpecsActor, projectId: string, proposal: TargetProposal): Promise<RenamedPage[]> {
  if (isKnowledgeTarget(proposal.target)) {
    await applyKnowledgeMove(tx, s, person, projectId, proposal)
    return []
  }
  const right = rightOf(proposal.kind, proposal.target, projectId)
  if (!right) throw new ApiError('conflict', 'This proposal names nothing that can be changed this way.', { details: { reason: 'unsupported_target' } })
  await s.checkSpecs(tx, person, right.action, right.on)
  const { target } = proposal
  await refuseChangedTarget(tx, person.userId, projectId, proposal)
  if (proposal.kind === 'rename') {
    if (target.type === 'spec') await updateSpec(tx, s.specs, person, target.id, { title: proposal.title })
    else if (target.type === 'document') return (await updateAndName(tx, s.specs, person, target.id, { title: proposal.title })).renamed
    else await updateWorkItem(tx, s.workItems, person, await liveItem(tx, target.id, projectId), { title: proposal.title })
    return []
  }
  if (proposal.kind === 'move' && target.type === 'document') {
    if (!(await isFeatureDocument(tx, target.id))) throw new ApiError('conflict', 'Only a feature document moves.', { details: { reason: 'unsupported_target' } })
    const body = { parentId: proposal.to?.id ?? null, ...(proposal.before ? { before: proposal.before.id } : {}), ...(proposal.after ? { after: proposal.after.id } : {}) }
    await moveFeature(tx, s.specs, person, target.id, body)
    return []
  }
  if (proposal.kind === 'move') {
    const parent = proposal.to ? await liveItem(tx, proposal.to.id, projectId) : null
    await updateWorkItem(tx, s.workItems, person, await liveItem(tx, target.id, projectId), { parent })
    return []
  }
  if (target.type === 'spec') await deleteSpec(tx, s.specs, person, target.id)
  else if (target.type === 'document') await deleteProjectDoc(tx, s.specs, person, target.id)
  else if (target.type === 'work_item') await deleteWorkItem(tx, s.workItems, person, await liveItem(tx, target.id, projectId))
  return []
}

/**
 * KB-2: a knowledge file or folder of the project into a knowledge folder of the project (or out of every folder), as
 * the person with `knowledge.manage` there, through the routes' own services (the lock, the checks and the activity
 * event). 403 while `specs.knowledge_folders` is off; 404 when the file, the folder or where it goes is gone; 409
 * `tree_invalid` for one that would go into itself or past five levels, `conflict` (`connected`) for what a connected source keeps.
 */
async function applyKnowledgeMove(tx: OrgTx, s: ProposalServices, person: SpecsChangeActor & SpecsActor, projectId: string, proposal: TargetProposal): Promise<void> {
  const named = proposal.target
  if (proposal.kind !== 'move' || !isKnowledgeTarget(named) || (proposal.to && proposal.to.type !== 'knowledge_folder')) {
    throw new ApiError('conflict', 'This proposal names nothing that can be changed this way.', { details: { reason: 'unsupported_target' } })
  }
  if (!s.knowledge) throw new ApiError('unavailable', 'Knowledge files are not available here.')
  if (!s.knowledge.foldersEnabled({ orgId: tx.orgId, userId: person.userId })) {
    throw new ApiError('feature_disabled', 'Knowledge folders are turned off for now.', { details: { flag: 'specs.knowledge_folders' } })
  }
  if (!(await mayManageKnowledge(tx, person.userId, projectId))) throw new ApiError('forbidden', 'Your role does not allow moving knowledge files in this project.')
  const target = await findProposalTarget(tx, projectId, person.userId, { type: named.type, id: named.id })
  if (!target) throw new ApiError('not_found', 'The knowledge file or folder this proposal names is gone.')
  const actor = { userId: person.userId, ...(person.meta ? { meta: person.meta } : {}) }
  await lockKnowledge(tx)
  // KNW-2: a page goes with everything below it
  await moveInTree(tx, s.knowledge.context, actor, projectId, { item: knowledgeRef(target), under: proposal.to ? { folderId: proposal.to.id } : null })
}

/**
 * TST-2: a `test_cases` proposal's cases, made by TST-1's `createTestCase` in the caller's transaction (with the
 * proposal's mark, so all or none): always Draft, with the actor's source (`agent`, the chat as reference) and the
 * person as creator, linked to their criteria of the proposal's spec by its slug now. 404 when the spec is gone; 422
 * `invalid_test_case` (rule `not_a_criterion`) when one of the criteria is no longer in it; TST-1's own refusals as they
 * are (422 `limit_reached` past 5,000 cases a project). All or none: the caller's transaction.
 *
 * TST-7: with `update`, the one case changes the existing case instead (`updateTestCase`: a new version with the
 * actor's source, its history keeping the old one; 404 when the case is gone, 409 `version_conflict` when it changed
 * since the agent read it) and nothing is created: its title and steps, its description and preconditions when given,
 * and its criteria added to the case's own. With `bug`, every case is then linked to that bug (404 when it is gone; 422
 * `limit_reached` past 50 cases a bug).
 *
 * RUL-8: the cases of a feature test its rules: one whose rule left the text since refuses the proposal (422, rule
 * `not_in_project`); one whose rule was reworded is made and marked, for the person who reviews the draft. The same for the
 * criteria of a spec: each link keeps the words the case was drafted from (drafted-from.ts), and `reworded` names those that say
 * something else by now.
 */
export async function createProposedTestCases(tx: OrgTx, env: TestsEnv, actor: TestsActor, projectId: string, proposal: TestCasesProposal): Promise<{ made: NonNullable<AgentChatApplied['testCases']>; reworded: string[] }> {
  const bug = proposal.bug ? await readBug(tx, proposal.bug.id, { forUpdate: true }) : null
  if (proposal.bug && (!bug || bug.projectId !== projectId)) throw new ApiError('not_found', 'The bug this proposal names is gone.')
  const made = await proposedCases(tx, env, actor, projectId, proposal)
  if (bug) {
    const at = new Date(env.now())
    for (const c of made) await linkBugCase(tx, bug, c.id, 'agent', actor, at)
  }
  return { made, reworded: proposal.specId ? rewordedSince(await criteriaNow(tx, proposal.specId), proposal) : [] }
}

async function proposedCases(tx: OrgTx, env: TestsEnv, actor: TestsActor, projectId: string, proposal: TestCasesProposal): Promise<NonNullable<AgentChatApplied['testCases']>> {
  let slug: string | null = null
  if (proposal.specId) {
    const spec = await getSpecRow(tx, proposal.specId)
    if (!spec || spec.projectId !== projectId || spec.deletedAt) throw new ApiError('not_found', 'The spec this proposal names is gone.')
    slug = spec.slug
    // a criterion taken out of the requirements since the agent proposed: draft again rather than link to nothing
    const known = await criteriaNow(tx, spec.id)
    for (const [i, c] of proposal.cases.entries()) {
      const gone = c.criteria.find((id) => !known.has(id))
      if (gone !== undefined) {
        throw new ApiError('invalid_test_case', `Criterion ${gone} is no longer in the spec: nothing was created. Ask the agent to draft the cases again.`, {
          details: { field: `cases.${i}.criteria`, rule: 'not_a_criterion', criterionId: gone },
        })
      }
    }
  }
  if (proposal.feature) {
    const feature = await draftableFeature(tx, projectId, proposal.feature.id, new Date(env.now()))
    if (!feature) throw new ApiError('not_found', 'The feature document this proposal names is gone.')
    const known = new Set(feature.rules.map((r) => r.id))
    for (const [i, c] of proposal.cases.entries()) {
      const gone = c.rules?.find((r) => !known.has(r.ruleId))
      if (gone) {
        throw new ApiError('invalid_test_case', `${ruleName(gone)} is no longer a rule of the feature: nothing was created. Ask the agent to draft the cases again.`, {
          details: { field: `cases.${i}.rules`, rule: 'not_in_project', ruleId: gone.ruleId },
        })
      }
    }
  }
  const specSlug = slug
  // WRK-3: a line of the item that somebody took out or worded anew since: draft again rather than link to other words
  if (proposal.item) await lockWording(tx, proposal.item.id)
  const itemRow = proposal.item ? await readItem(tx, proposal.item.id) : null
  if (proposal.item && itemRow?.projectId !== projectId) throw new ApiError('not_found', 'The work item this proposal names is gone.')
  const ownLines = new Set(itemRow?.acceptance.map(wordingKey))
  for (const [i, c] of proposal.cases.entries()) {
    const gone = c.lines?.find((text) => !ownLines.has(wordingKey(text)))
    if (gone !== undefined) {
      throw new ApiError('invalid_test_case', `${proposal.item!.key} does not have the line "${gone.length > 100 ? `${gone.slice(0, 100)}…` : gone}" any more: nothing was created. Ask the agent to draft the cases again.`, {
        details: { field: `cases.${i}.lines`, rule: 'not_a_line' },
      })
    }
  }
  const linkLines = async (caseId: string, c: AgentChatProposedTestCase) => {
    if (!itemRow) return
    for (const text of c.lines ?? []) await changeLineTests(tx, env, actor, projectId, itemRow.id, async () => linesOf(itemRow), { criterion: null, text }, { add: [caseId], remove: [] })
  }
  const linkCriteria = async (caseId: string, c: AgentChatProposedTestCase) => {
    if (!proposal.specId) return
    const drafted = draftedKeys(proposal)
    await setCriteriaWords(tx, caseId, proposal.specId, Object.fromEntries(c.criteria.flatMap((id) => (drafted[id] ? [[id, drafted[id]]] : []))))
  }
  const rulesOf = (c: AgentChatProposedTestCase) => (c.rules ?? []).map(({ ruleId, key, limit, side }) => ({ ruleId, key, ...(limit !== undefined && side !== undefined ? { limit, side } : {}) }))
  if (proposal.update) {
    const [c] = proposal.cases
    if (!c) throw new ApiError('invalid_test_case', 'The proposal names no case.')
    const row = await readCase(tx, proposal.update.caseId)
    if (!row || row.projectId !== projectId) throw new ApiError('not_found', 'The test case this proposal names is gone.')
    const own = (await linksNow(tx, row.id)).criteria
    const added = specSlug ? c.criteria.map((id) => criterionRef(specSlug, id)).filter((ref) => !own.includes(ref)) : []
    if (own.length + added.length > TEST_LIMITS.criteriaPerCase) {
      throw new ApiError('invalid_test_case', `A test case checks at most ${TEST_LIMITS.criteriaPerCase} criteria: nothing was changed.`, { details: { field: 'cases.0.criteria', rule: 'max_items', max: TEST_LIMITS.criteriaPerCase } })
    }
    const { row: changed } = await updateTestCase(tx, env, actor, row.id, {
      version: proposal.update.version,
      title: c.title,
      ...(c.description !== undefined ? { description: c.description } : {}),
      ...(c.preconditions !== undefined ? { preconditions: c.preconditions } : {}),
      steps: c.steps,
      ...(added.length > 0 ? { criteria: [...own, ...added] } : {}),
    })
    await linkCriteria(row.id, c)
    await linkLines(row.id, c)
    await linkDraftedRules(tx, env, actor, row, rulesOf(c))
    return [{ id: changed.id, number: changed.number }]
  }
  const made: NonNullable<AgentChatApplied['testCases']> = []
  for (const c of proposal.cases) {
    const row = await createTestCase(tx, env, actor, projectId, {
      title: c.title,
      ...(c.description ? { description: c.description } : {}),
      ...(c.preconditions ? { preconditions: c.preconditions } : {}),
      steps: c.steps,
      status: 'draft',
      ...(specSlug && c.criteria.length > 0 ? { criteria: c.criteria.map((id) => criterionRef(specSlug, id)) } : {}),
    })
    await linkCriteria(row.id, c)
    await linkLines(row.id, c)
    await linkDraftedRules(tx, env, actor, row, rulesOf(c))
    made.push({ id: row.id, number: row.number })
  }
  return made
}

/** WI-2: the note each discussion gets when a duplicate is merged (the person who applied it is its author). */
export const mergedIntoNote = (kept: string) => `Canceled as a duplicate of ${kept}: the work goes on there.`
export const mergedFromNote = (duplicate: string) => `${duplicate} was canceled as a duplicate of this item.`

/**
 * #2231: makes the phases that a plan brings, in its order behind those that are there, and gives its changes their real ids. One that
 * somebody made since under the same name is the one. They go again with everything else when a change is refused.
 */
async function withTheirPhases(tx: OrgTx, c: WorkItemsContext, actor: WorkItemActor, projectId: string, { changes, newPhases = [] }: ItemChangesProposal): Promise<{ changes: ItemChangesProposal['changes']; phases: NonNullable<CardUndo['phases']> }> {
  const phases: NonNullable<CardUndo['phases']> = []
  const real = new Map<string, string>()
  for (const { id, name } of newPhases) {
    const there = await phaseNamed(tx, projectId, name)
    const phase = there ?? (await createPhase(tx, c, actor, projectId, { name }))
    if (!there) phases.push({ id: phase.id, name: phase.name })
    real.set(id, phase.id)
  }
  return { changes: changes.map((ch) => (ch.phase && real.has(ch.phase.id) ? { ...ch, phase: { ...ch.phase, id: real.get(ch.phase.id)! } } : ch)), phases }
}

/**
 * WI-2: a `work_item_changes` proposal's changes, as the person in the caller's transaction (with the proposal's mark,
 * so all or none), each item at the version it had when proposed (409 `version_conflict` naming the items changed since,
 * as the bulk edit answers it):
 *
 * - First the plan is checked against the project now: every item and every item kept is there (404 naming it), the
 *   items kept are not canceled and the phases exist (409 `conflict`, `details.reason` `duplicate_canceled` or
 *   `phase_gone`), and no item ends in an earlier phase than an item it waits for (409 `conflict`, `phase_order`,
 *   naming the dependencies: a phase reordered or a dependency added since the proposal).
 * - The phases go through the bulk edit of the work item views (`bulkUpdateWorkItems`, one edit per phase), so the
 *   history, the activity entry and the write-back are a bulk edit's.
 * - A cancel is the cancel of one item (`cancelWorkItem`: 409 `conflict` `has_children` when its task line has open
 *   sub-tasks, nothing changed); a merge is a cancel, then a note in each item's discussion naming the other. The notes
 *   are the person's comments, not limited by the 30 a minute (a proposal holds 100 changes at most); a discussion that
 *   holds the most comments it may keeps its note out.
 *
 * - WLK-6: lines are added behind the item's Done when as it is now (`updateWorkItem`), without those that stand there. What a person
 *   wrote stays, so an item that somebody changed since is no reason to refuse.
 *
 * Answers the items changed, by id and key, in the proposal's order, and what those that are different now had before
 * (`take-back.ts`).
 */
export async function applyItemChanges(tx: OrgTx, c: WorkItemsContext, actor: WorkItemActor, projectId: string, proposal: ItemChangesProposal): Promise<{ changed: NonNullable<AgentChatApplied['changed']>; before: ItemBefore[]; phases: NonNullable<CardUndo['phases']> }> {
  const { changes, phases: made } = await withTheirPhases(tx, c, actor, projectId, proposal)
  // all at once and by id: below they come phase by phase, in which another change of several items would meet them in another order
  await lockItems(tx, changes.flatMap((ch) => [ch.item.id, ...(ch.duplicateOf ? [ch.duplicateOf.id] : [])]))
  const [items, phases] = await Promise.all([planItems(tx, projectId), projectPhases(tx, projectId)])
  const byId = new Map(items.map((i) => [i.id, i]))
  const phaseIds = new Set(phases.map((p) => p.id))
  for (const ch of changes) {
    if (!byId.has(ch.item.id)) throw new ApiError('not_found', `${ch.item.key} is gone: it was deleted since the proposal, so nothing was changed.`, { details: { item: ch.item.key } })
    if (ch.phase && !phaseIds.has(ch.phase.id)) throw new ApiError('conflict', `The phase ${ch.phase.name} was deleted since the proposal, so nothing was changed.`, { details: { reason: 'phase_gone', item: ch.item.key } })
    if (ch.duplicateOf) {
      const kept = byId.get(ch.duplicateOf.id)
      if (!kept) throw new ApiError('not_found', `${ch.duplicateOf.key} is gone: it was deleted since the proposal, so nothing was changed.`, { details: { item: ch.duplicateOf.key } })
      if (kept.canceled) throw new ApiError('conflict', `${kept.key} was canceled since the proposal, so ${ch.item.key} cannot be merged into it; nothing was changed.`, { details: { reason: 'duplicate_canceled', item: ch.item.key } })
    }
  }
  const problems = phaseOrderProblems(
    items,
    phases,
    changes.map((ch) => ({ itemId: ch.item.id, ...(ch.phase !== undefined ? { phaseId: ch.phase?.id ?? null } : {}), ...(ch.cancel ? { cancel: true } : {}) })),
    new Set(changes.filter((ch) => ch.phase !== undefined).map((ch) => ch.item.id)),
  )
  if (problems.length > 0) {
    throw new ApiError('conflict', `The phases or dependencies changed since the proposal: ${problems.slice(0, 5).map(phaseOrderProblemText).join('; ')}. Nothing was changed; ask the agent to plan again.`, {
      details: { reason: 'phase_order', problems: problems.slice(0, 50) },
    })
  }
  // the phases: one bulk edit per phase, all in this transaction
  const byPhase = new Map<string | null, typeof changes>()
  const before = new Map<string, ItemBefore>()
  const had = (key: string): ItemBefore => {
    const known = before.get(key)
    if (known) return known
    const made: ItemBefore = { id: changes.find((ch) => ch.item.key === key)!.item.id, key }
    before.set(key, made)
    return made
  }
  for (const ch of changes) {
    if (ch.phase === undefined) continue
    const key = ch.phase?.id ?? null
    byPhase.set(key, [...(byPhase.get(key) ?? []), ch])
  }
  for (const [phase, list] of byPhase) {
    try {
      const done = await bulkUpdateWorkItems(tx, c, actor, projectId, { items: list.map((ch) => ({ key: ch.item.key, version: ch.version })), set: { phase } })
      for (const was of done.before) had(was.key).phaseId = was.phaseId ?? null
    } catch (err) {
      // the bulk edit names its stale items: the first is the one the person reads about
      if (!(err instanceof ApiError && err.code === 'version_conflict')) throw err
      const details = err.details && typeof err.details === 'object' && !Array.isArray(err.details) ? (err.details as Record<string, unknown>) : {}
      const stale = Array.isArray(details.stale) ? (details.stale as Array<{ key?: unknown }>) : []
      const first = typeof stale[0]?.key === 'string' ? stale[0].key : list[0]!.item.key
      throw new ApiError('version_conflict', `${first} changed since the proposal, so nothing was changed.`, { details: { ...details, item: first }, cause: err })
    }
  }
  // the lines for a Done when, behind those that stand there
  for (const ch of changes) {
    if (!ch.addDoneWhen) continue
    const was = await readItem(tx, ch.item.id)
    if (!was) throw new ApiError('not_found', `${ch.item.key} is gone: it was deleted since the proposal, so nothing was changed.`, { details: { item: ch.item.key } })
    if (was.status === 'canceled') throw new ApiError('conflict', `${ch.item.key} was canceled since the proposal, so nothing was changed.`, { details: { reason: 'item_canceled', item: ch.item.key } })
    const acceptance = [...was.acceptance, ...newDoneWhen(was.acceptance, ch.addDoneWhen).map((n) => ch.addDoneWhen![n]!)]
    if (acceptance.length === was.acceptance.length) continue
    const problem = tooMuchDoneWhen(acceptance)
    if (problem) throw new ApiError('conflict', `Somebody wrote more in the meantime: with these lines the Done when of ${ch.item.key} ${problem}, so nothing was changed.`, { details: { reason: 'done_when_full', item: ch.item.key } })
    try {
      await updateWorkItem(tx, c, actor, ch.item.id, { description: { acceptance } })
      had(ch.item.key).doneWhen = was.acceptance
    } catch (err) {
      throw namingItem(err, ch.item.key)
    }
  }
  // the cancels and merges, one item at a time
  const notes: WorkItemsContext = { ...c, rateLimits: undefined }
  for (const ch of changes) {
    if (!ch.cancel) continue
    const was = await readItem(tx, ch.item.id)
    try {
      await cancelWorkItem(tx, c, actor, ch.item.id, ch.version)
      if (was && was.status !== 'canceled') had(ch.item.key).canceled = { blockedReason: was.status === 'blocked' ? was.blockedReason : null }
    } catch (err) {
      throw namingItem(err, ch.item.key)
    }
    if (!ch.duplicateOf) continue
    for (const [itemId, body] of [
      [ch.item.id, mergedIntoNote(ch.duplicateOf.key)],
      [ch.duplicateOf.id, mergedFromNote(ch.item.key)],
    ] as const) {
      try {
        const note = await addComment(tx, notes, actor, itemId, { body })
        const own = before.get(ch.item.key)
        if (own) own.notes = [...(own.notes ?? []), note.id]
      } catch (err) {
        if (!(err instanceof ApiError && err.code === 'limit_reached')) throw err
      }
    }
  }
  return { changed: changes.map((ch) => ({ id: ch.item.id, key: ch.item.key })), before: [...before.values()], phases: made }
}

/** The refusal of one item's change, with the item that the person has to look at. */
function namingItem(err: unknown, item: string): unknown {
  if (!(err instanceof ApiError)) return err
  const details = err.details && typeof err.details === 'object' && !Array.isArray(err.details) ? err.details : {}
  return new ApiError(err.code, err.message, { details: { ...details, item }, headers: err.headers, cause: err })
}

/** A work item of the project by id, or 404. */
async function liveItem(tx: OrgTx, id: string, projectId: string): Promise<string> {
  const loc = await findItem(tx, id)
  if (!loc || loc.projectId !== projectId) throw new ApiError('not_found', 'The work item this proposal names is gone.')
  return loc.id
}

/** Deletes a comment the person's chat agent made (SPC-05's delete: "Comment deleted" stays in the thread). */
export async function deleteProposedComment(s: ProposalServices, db: { withOrg: OrgWith }, person: SpecsChangeActor, orgId: string, projectId: string, commentId: string): Promise<void> {
  if (!s.comments) throw new ApiError('unavailable', 'Comments are not available here.')
  const found = await db.withOrg(orgId, (tx) => agentComment(tx, commentId, person.userId), { userId: person.userId, name: 'specs.agent_chat.comment_target' })
  if (!found || found.projectId !== projectId) throw new ApiError('not_found', 'The comment this proposal names is gone.')
  await deleteComment(s.comments, { userId: person.userId, source: 'person', ...(person.meta ? { meta: person.meta } : {}) }, orgId, commentId)
}

type OrgWith = <T>(orgId: string, fn: (tx: OrgTx) => Promise<T>, opts: { userId?: string; name: string }) => Promise<T>
