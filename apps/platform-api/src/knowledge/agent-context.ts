/**
 * Knowledge snippets for SAG-01's agent jobs (SAG-02 step 7): the `draft` and `refine` kinds search the project's
 * knowledge, as the person who asked, with the spec's name, the target document's title, the first 500 characters of
 * the spec's introduction and the instruction, and pass up to 5 hits to the prompt as `knowledge`
 * (`SpecAgentKnowledgeSnippet`). Files linked to the target document (step 8) come first. The job keeps the file
 * versions it quoted in `agent_jobs.knowledge_used`.
 *
 * While the kill switch `specs.knowledge` is off the search finds nothing; when it fails, the job goes on without
 * snippets (dispatcher.ts).
 */
import type { OrgTx } from '@nexgile/db'
import type { SpecAgentKnowledgeSnippet } from '@nexgile/spec-model'
import { linkedFileIds } from './links.ts'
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
}

export type AgentKnowledgeSearch = (tx: OrgTx, input: AgentKnowledgeInput) => Promise<AgentKnowledge>

/** The first `max` characters of a Markdown text as words: headings' marks, emphasis and links' targets left out. */
export function plainStart(markdown: string, max: number): string {
  const text = markdown
    .replace(/```[\s\S]*?(```|$)/g, ' ')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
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

/**
 * The search, in a transaction of the organisation (the dispatcher's own, after the dispatch: a failed search must
 * not undo it). It throws what the database throws; the dispatcher logs it and goes on without snippets.
 */
export function createAgentKnowledgeSearch(options: AgentKnowledgeOptions): AgentKnowledgeSearch {
  return async (tx, input) => {
    if (!options.enabled(tx.orgId)) return { snippets: [], used: [] }
    const query = agentKnowledgeQuery(input)
    if (!query) return { snippets: [], used: [] }
    const preferFileIds = input.documentId ? await linkedFileIds(tx, 'document', input.documentId) : []
    const hits = await options.retriever.search(tx, {
      projectId: input.projectId,
      viewerId: input.viewerId,
      query,
      match: 'any',
      limit: AGENT_KNOWLEDGE_HITS,
      maxChars: AGENT_KNOWLEDGE_MAX_CHARS,
      preferFileIds,
    })
    const used = new Map<string, KnowledgeUsed>()
    for (const h of hits) used.set(`${h.fileId}:${h.version}`, { fileId: h.fileId, version: h.version })
    return {
      // KB-1.2: the file's id, so a job with the Specs tools can read the whole file (shown only to such a job)
      snippets: hits.map((h) => ({ source: h.name, ...(h.headingPath.length > 0 ? { section: h.headingPath.join(' > ') } : {}), text: h.snippet, fileId: h.fileId })),
      used: [...used.values()],
    }
  }
}
