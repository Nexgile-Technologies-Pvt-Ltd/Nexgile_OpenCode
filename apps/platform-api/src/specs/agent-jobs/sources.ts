/**
 * GRN-6.1: the sources a person picks for a Draft or Refine job ("Use these sources"): AGT-4's references but a
 * member (the same picker makes both), at most `AGENT_JOB_LIMITS.sourcesMax`.
 *
 * - `checkedJobSources` (create): each one resolved with the person's rights in the job's project, as AGT-4 resolves a
 *   question's references (`checkedReferences`). One of another project or organisation, deleted, made up, or that the
 *   person may not read answers 404 `not_found` with `details.reason` `source_not_found` and the source's `index`,
 *   before anything is queued. The same item twice is kept once. What is stored (`agent_jobs.sources`, migration 0115)
 *   is what each one was called then, and a passage's text (until the job is final: `finishJob`).
 * - `promptJobSources` (dispatch): each one read again as the person who asked; one they may no longer read, or that is
 *   gone, is left out and counted. With the Specs read tools (KB-1.2) the prompt names the tool that reads each one and
 *   holds the text only of a passage, a feedback item and a theme (no tool reads those one by one); without the tools it
 *   holds every source's text. Texts share `JOB_SOURCE_PROMPT_CHARS`, the shorter whole first.
 * - `jobSourceViews`: the sources as the job's answer names them.
 *
 * The kill switch `specs.agent_job_sources` is checked by the callers (service.ts at create, dispatcher.ts at dispatch).
 */
import type { OrgTx } from '@nexgile/db'
import { AGENT_JOB_LIMITS, isKnowledgeImageType, type AgentJobSource, type AgentJobSourceView } from '@nexgile/platform-client'
import { agentChatAllotChars, agentChatHeadingSection, type AgentChatPromptReference, type AgentChatPromptWorkItem } from '@nexgile/shared/specs/agent-chat-prompt'
import type { SpecAgentJobTools, SpecAgentSource } from '@nexgile/spec-model'
import { ApiError } from '../../http/errors.ts'
import { restrictedFiles } from '../../knowledge/readers/store.ts'
import type { ContextReader } from '../agent-chat/context.ts'
import { checkedReferences, promptReferencesOf, referenceLabel, storedReferencesOf, type StoredReference } from '../agent-chat/references.ts'

/** Characters of the sources' texts one job's prompt holds in all. */
export const JOB_SOURCE_PROMPT_CHARS = 100_000

/** The sources as stored, each resolved with the person's rights (404 `source_not_found` and its `index` for one they may not read). */
export async function checkedJobSources(tx: OrgTx, who: ContextReader, sources: readonly AgentJobSource[]): Promise<StoredReference[]> {
  try {
    const checked = await checkedReferences(tx, who, sources)
    // SRC-6: the project sees what a job was given. A file with readers of its own is there without its name
    const restricted = await restrictedFiles(tx, checked.flatMap((r) => (r.kind === 'knowledgeFile' ? [r.id] : [])))
    return checked.map((r) => (r.kind === 'knowledgeFile' && restricted.has(r.id) ? { ...r, name: '' } : r))
  } catch (err) {
    const details = err instanceof ApiError ? (err.details as { reason?: unknown; index?: unknown } | undefined) : undefined
    if (err instanceof ApiError && err.code === 'not_found' && details?.reason === 'reference_not_found') {
      throw new ApiError('not_found', 'A source is not in this project, or you may not read it.', { details: { reason: 'source_not_found', index: details.index } })
    }
    throw err
  }
}

/** A job's stored sources (entries that are not one, and members, are left out). */
export function storedJobSourcesOf(raw: unknown): StoredReference[] {
  return storedReferencesOf(raw).filter((r) => r.kind !== 'member')
}

const cut = (s: string, max: number) => ([...s].length <= max ? s : `${[...s].slice(0, max - 1).join('')}…`)

/** The sources as the job's answer names them. */
export function jobSourceViews(raw: unknown): AgentJobSourceView[] {
  const out: AgentJobSourceView[] = []
  for (const r of storedJobSourcesOf(raw)) {
    if (r.kind === 'member') continue
    out.push({ kind: r.kind, id: r.id, label: cut(referenceLabel(r), AGENT_JOB_LIMITS.sourceLabelChars), passage: r.kind === 'document' && r.passage !== null })
  }
  return out
}

/** The first `n` UTF-16 units of `s`, never half of a surrogate pair. */
function firstUnits(s: string, n: number): string {
  if (s.length <= n) return s
  const code = s.charCodeAt(n - 1)
  return s.slice(0, code >= 0xd800 && code <= 0xdbff ? n - 1 : n)
}

/** A work item's text: its purpose, acceptance criteria and what is out of scope (as the chat's prompt gives it). */
function workItemText(i: AgentChatPromptWorkItem): string {
  return [
    'Purpose:',
    i.purpose.trim() || '(none)',
    '',
    'Acceptance criteria:',
    ...(i.acceptance.length > 0 ? i.acceptance.map((a) => `- ${a}`) : ['(none)']),
    '',
    'Out of scope:',
    i.outOfScope.trim() || '(none)',
  ].join('\n')
}

/** Whether a knowledge file's current version is an image (`view_knowledge_image` shows it). */
async function knowledgeImages(tx: OrgTx, fileIds: readonly string[]): Promise<Set<string>> {
  if (fileIds.length === 0) return new Set()
  const rows = await tx.named('specs.agent_jobs.source_images')<{ id: string; contentType: string }>`
    select f.id, v.content_type as "contentType" from knowledge_files f
    join knowledge_versions v on v.org_id = f.org_id and v.file_id = f.id and v.version = f.current_version
    where f.org_id = ${tx.orgId} and f.id = any(${`{${fileIds.join(',')}}`}::uuid[])`
  return new Set(rows.filter((r) => isKnowledgeImageType(r.contentType)).map((r) => r.id))
}

/** A source for the prompt, before its text is fitted: `text` is what the prompt may hold of it (null: none). */
function sourceOf(r: AgentChatPromptReference, tools: SpecAgentJobTools | null, images: ReadonlySet<string>): SpecAgentSource | null {
  switch (r.kind) {
    case 'document': {
      const d = r.document
      const attrs: Record<string, string> = { document_kind: d.kind, ...(d.specName ? { spec: d.specName } : {}) }
      const read = tools ? { tool: 'read_spec_document', args: { document: d.id } } : undefined
      if (r.passage) return { kind: 'passage', id: d.id, title: d.title, attrs: { ...attrs, ...(r.heading ? { heading: r.heading } : {}) }, ...(read ? { read } : {}), text: r.passage }
      const section = r.heading && d.markdown !== null ? agentChatHeadingSection(d.markdown, r.heading) : null
      if (r.heading && section !== null) return { kind: 'section', id: d.id, title: d.title, attrs: { ...attrs, heading: r.heading }, ...(read ? { read } : {}), text: read ? null : section }
      // the whole document (also when the heading the person picked is gone from it)
      return { kind: 'document', id: d.id, title: d.title, attrs, ...(read ? { read } : {}), text: read ? null : d.markdown }
    }
    case 'workItem': {
      const i = r.item
      const read = tools ? { tool: 'get_work_item', args: { item: i.key } } : undefined
      return { kind: 'work_item', id: i.id, title: `${i.key} ${i.title}`, attrs: { key: i.key, status: i.status, ...(i.specName ? { spec: i.specName } : {}) }, ...(read ? { read } : {}), text: read ? null : workItemText(i) }
    }
    case 'feedbackItem': {
      const f = r.item
      return { kind: 'feedback_item', id: f.id, title: `#${f.number} ${f.title}`, attrs: { status: f.status, ...(f.themeTitle ? { theme: f.themeTitle } : {}) }, text: f.body }
    }
    case 'theme': {
      const t = r.theme
      const items = t.items.map((it) => `- #${it.number} ${it.title}`)
      const text = [t.description?.trim() || '(no description)', '', items.length > 0 ? `Feedback in this theme (${t.itemCount} in all, the newest ${items.length}):` : 'No feedback is in this theme yet.', ...items].join('\n')
      return { kind: 'feedback_theme', id: t.id, title: `#${t.number} ${t.title}`, attrs: { status: t.status }, text }
    }
    case 'knowledgeFile': {
      const k = r.file
      const read = tools?.knowledge ? { tool: images.has(k.id) ? 'view_knowledge_image' : 'read_knowledge_file', args: { fileId: k.id } } : undefined
      return { kind: 'knowledge_file', id: k.id, title: k.name, ...(read ? { read } : {}), text: read ? null : k.text, ...(k.readingNotes ? { readingNotes: k.readingNotes } : {}), ...(k.origin ? { origin: k.origin } : {}), ...(k.state ? { state: k.state } : {}), ...(k.trust ? { trust: k.trust } : {}) }
    }
    // a member is no source; a file attached to a chat's question (AGT-4.2) belongs to that chat, never to a job
    case 'member':
    case 'attachment':
      return null
  }
}

/**
 * The sources for a job's prompt, read again as the person who asked (`who`); those they may no longer read, or that
 * are gone, are left out and counted. `tools`: the job's Specs read tools (null: none, so every text is in the prompt).
 */
export async function promptJobSources(tx: OrgTx, who: ContextReader, stored: readonly StoredReference[], tools: SpecAgentJobTools | null): Promise<{ sources: SpecAgentSource[]; unavailable: number }> {
  const { references, unavailable } = await promptReferencesOf(tx, who, stored.filter((r) => r.kind !== 'member'))
  const images = await knowledgeImages(tx, references.flatMap((r) => (r.kind === 'knowledgeFile' ? [r.file.id] : [])))
  const drafts = references.map((r) => sourceOf(r, tools, images)).filter((s): s is SpecAgentSource => s !== null)
  const allot = agentChatAllotChars(drafts.map((s) => s.text?.length ?? 0), JOB_SOURCE_PROMPT_CHARS)
  const sources = drafts.map((s, i) => {
    if (!s.text) return { ...s, text: null }
    const text = firstUnits(s.text, allot[i]!)
    return { ...s, text: text || null, ...(text.length < s.text.length ? { cut: true } : {}) }
  })
  return { sources, unavailable }
}
