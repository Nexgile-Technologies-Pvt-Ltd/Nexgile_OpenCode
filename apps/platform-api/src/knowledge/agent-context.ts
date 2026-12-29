/**
 * Knowledge snippets for SAG-01's agent jobs (SAG-02 step 7): the `draft` and `refine` kinds search the project's
 * knowledge, as the person who asked, with the spec's name, the target document's title, the first 500 characters of
 * the spec's introduction and the instruction, and pass up to 5 hits to the prompt as `knowledge`
 * (`SpecAgentKnowledgeSnippet`). Files linked to the target document (step 8) come first. The job keeps the file
 * versions it quoted in `agent_jobs.knowledge_used`.
 *
 * DRD-1: a snippet of a file whose reading left something out says so (`readingNotes`). No search finds a file without
 * text, so a file linked to the target document that has none comes as a snippet of its notes alone: the job must not
 * draft as if the file were not there.
 *
 * REG-2, TRC-3: a file that another one replaces gives no snippet, nor one that was withdrawn, unless it is linked to the
 * document and has no text: then the snippet says so.
 *
 * While the kill switch `specs.knowledge` is off the search finds nothing; when it fails, the job goes on without
 * snippets (dispatcher.ts).
 */
import type { OrgTx } from '@nexgile/db'
import type { KnowledgeReadingNote } from '@nexgile/platform-client'
import type { SpecAgentKnowledgeSnippet } from '@nexgile/spec-model'
import { textArray } from '../modules/oauth/clients.ts'
import { knowledgeReadScopes } from './authz.ts'
import { keepsAny, keptAmong } from './labels/kept.ts'
import { linkedFileIds } from './links.ts'
import { originsOf } from './origins.ts'
import { inScopes } from './shared/rule.ts'
import { stateMarksOf } from './states/read.ts'
import { trustOf } from './trust/read.ts'
import { parseReadingReport, readingNoteTexts } from './reading-report.ts'
import type { KnowledgeRetriever } from './retrieve.ts'

/** Hits an agent job gets. */
export const AGENT_KNOWLEDGE_HITS = 5
/** Characters of all its snippets together. */
export const AGENT_KNOWLEDGE_MAX_CHARS = 6000
/** Characters of the spec's introduction in the query. */
export const AGENT_INTRO_CHARS = 500

/** A file version a job's prompt quoted (`agent_jobs.knowledge_used`). */
export interface KnowledgeUsed {
  fileId: string
  version: number
}

export interface AgentKnowledgeInput {
  projectId: string
  /** The person who asked (`requested_by`): their permissions decide what the job may read. */
  viewerId: string
  specName: string
  title: string
  /** The spec's introduction (its first document), or the target document for a steering target. */
  intro: string
  instruction?: string
  /** The target document: its linked files come first. */
  documentId?: string
}

export interface AgentKnowledge {
  snippets: SpecAgentKnowledgeSnippet[]
  used: KnowledgeUsed[]
  /** SRC-6.3: the sources whose files are left out, since they did not say in time who may open them. */
  notChecked: string[]
  /** SRC-15: files that match, or are linked to the document, and that their label keeps from the model of the job. */
  kept: string[]
}

export type AgentKnowledgeSearch = (tx: OrgTx, input: AgentKnowledgeInput) => Promise<AgentKnowledge>

/** The first `max` characters of a Markdown text as words: headings' marks, emphasis and links' targets left out. */
export function plainStart(markdown: string, max: number): string {
  const text = markdown
    .replace(/```[\s\S]*?(```|$)/g, ' ')
    .replace(/!?\[([^[\]]*)\]\((?:(?!\]\()[^)])*\)/g, '$1')
    .replace(/^\s{0,3}(#{1,6}|[-*+]|\d+[.)]|>)\s+/gm, '')
    .replace(/[*_`~|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  return text.slice(0, max)
}

/** The words the job searches with. */
export function agentKnowledgeQuery(input: Pick<AgentKnowledgeInput, 'specName' | 'title' | 'intro' | 'instruction'>): string {
  return [input.specName, input.title, plainStart(input.intro, AGENT_INTRO_CHARS), input.instruction ?? '']
    .map((part) => part.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join(' ')
}

export interface AgentKnowledgeOptions {
  retriever: KnowledgeRetriever
  /** The kill switch `specs.knowledge` for the organisation. */
  enabled: (orgId: string) => boolean
}

/** DRD-1: of these linked files, those without any text, which the viewer may read (at most `AGENT_KNOWLEDGE_HITS`, in the order they were linked). */
async function linkedWithoutText(tx: OrgTx, input: Pick<AgentKnowledgeInput, 'viewerId' | 'projectId'>, fileIds: readonly string[]): Promise<Array<{ fileId: string; name: string; version: number; report: KnowledgeReadingNote[] }>> {
  if (fileIds.length === 0) return []
  const scopes = await knowledgeReadScopes(tx, input.viewerId, input.projectId)
  const rows = await tx.named('knowledge.agent.linked_without_text')<{ fileId: string; name: string; version: number; report: unknown }>`
    select f.id as "fileId", f.name, v.version, v.reading_report as report
    from knowledge_files f join knowledge_versions v on v.org_id = f.org_id and v.file_id = f.id and v.version = f.current_version
    where f.org_id = ${tx.orgId} and f.id = any(${textArray(fileIds)}::uuid[]) and f.status = 'ready' and v.reading_report @> '[{"code": "no_text"}]'::jsonb
      and ${inScopes(tx, scopes, input.projectId)}`
  return rows
    .sort((a, b) => fileIds.indexOf(a.fileId) - fileIds.indexOf(b.fileId))
    .slice(0, AGENT_KNOWLEDGE_HITS)
    .map((r) => ({ fileId: r.fileId, name: r.name, version: r.version, report: parseReadingReport(r.report) }))
}

/** SRC-15: the files linked to the document that their label keeps from the model of the job. */
async function keptLinks(tx: OrgTx, documentId: string): Promise<string[]> {
  if (!(await keepsAny(tx))) return []
  return keptAmong(tx, await tx.readForModel(null, () => linkedFileIds(tx, 'document', documentId)))
}

/**
 * The search, in a transaction of the organisation (the dispatcher's own, after the dispatch: a failed search must
 * not undo it). It throws what the database throws; the dispatcher logs it and goes on without snippets.
 */
export function createAgentKnowledgeSearch(options: AgentKnowledgeOptions): AgentKnowledgeSearch {
  // SRC-6: the files linked to the document, too, are those the person who asked may open
  return (tx, input) => tx.readFilesAs({ userId: input.viewerId }, () => search(tx, input))

  async function search(tx: OrgTx, input: AgentKnowledgeInput): ReturnType<AgentKnowledgeSearch> {
    const none: AgentKnowledge = { snippets: [], used: [], notChecked: [], kept: [] }
    if (!options.enabled(tx.orgId)) return none
    const query = agentKnowledgeQuery(input)
    if (!query) return none
    const preferFileIds = input.documentId ? await linkedFileIds(tx, 'document', input.documentId) : []
    const { hits, notChecked, kept } = await options.retriever.searchCounting(tx, {
      projectId: input.projectId,
      viewerId: input.viewerId,
      query,
      match: 'any',
      limit: AGENT_KNOWLEDGE_HITS,
      maxChars: AGENT_KNOWLEDGE_MAX_CHARS,
      preferFileIds,
    })
    const silent = await linkedWithoutText(tx, input, preferFileIds.filter((id) => !hits.some((h) => h.fileId === id)))
    const origins = await originsOf(tx, [...silent, ...hits].map((f) => f.fileId))
    const states = await stateMarksOf(tx, silent.map((f) => f.fileId))
    const levels = await trustOf(tx, silent.map((f) => f.fileId))
    const originOf = (fileId: string) => (origins.has(fileId) ? { origin: origins.get(fileId)! } : {})
    const used = new Map<string, KnowledgeUsed>()
    for (const h of [...silent, ...hits]) used.set(`${h.fileId}:${h.version}`, { fileId: h.fileId, version: h.version })
    return {
      // KB-1.2: the file's id, so a job with the Specs tools can read the whole file (shown only to such a job)
      snippets: [
        ...silent.map((f) => ({ source: f.name, text: '', fileId: f.fileId, readingNotes: readingNoteTexts(f.report), ...(states.has(f.fileId) ? { state: states.get(f.fileId)! } : {}), ...(levels.has(f.fileId) ? { trust: levels.get(f.fileId)! } : {}), ...originOf(f.fileId) })),
        ...hits.map((h) => ({
          source: h.name,
          ...(h.headingPath.length > 0 ? { section: h.headingPath.join(' > ') } : {}),
          text: h.snippet,
          fileId: h.fileId,
          ...(h.match ? { match: h.match } : {}),
          ...(h.readingReport ? { readingNotes: readingNoteTexts(h.readingReport) } : {}),
          ...(h.documentState ? { state: h.documentState } : {}),
          ...(h.trust ? { trust: h.trust } : {}),
          ...originOf(h.fileId),
        })),
      ],
      used: [...used.values()],
      notChecked,
      kept: [...new Set([...kept, ...(input.documentId ? await keptLinks(tx, input.documentId) : [])])],
    }
  }
}
