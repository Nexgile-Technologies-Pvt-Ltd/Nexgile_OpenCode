/**
 * GRN-6.2: "Use these sources" in the Draft and Refine box: what a person may pick for the agent to work from, and
 * what the picked ones become in `POST …/agent-jobs` (GRN-6.1's `sources`, at most `AGENT_JOB_LIMITS.sourcesMax`).
 *
 * - Without a search: the project's knowledge files, then the organisation's, Ready ones only.
 * - With a search (`SEARCH_MIN_CHARS` or more): knowledge files whose name holds it, and the project's documents and
 *   work items that SPC-13's search finds (`specs.search.query`), each once.
 *
 * The document the job is for is left out: the agent reads it anyway. The server checks each one again with the
 * person's rights when the job is asked for (404 `source_not_found`): the list here only helps to pick.
 */
import { AGENT_JOB_LIMITS, type AgentJobSource, type PlatformClient } from '@nexgile/platform-client'

export type PickableKind = 'knowledgeFile' | 'document' | 'workItem'

/** A source the person may pick, or picked. */
export interface PickableSource {
  kind: PickableKind
  id: string
  /** Its name: a file's, a document's title after its spec (every spec has a "Requirements"), a work item's key and title. */
  label: string
  /** Where it is from (an i18n key): the project's knowledge, the organisation's, a document, a work item. */
  originKey: string
}

export const SOURCES_MAX = AGENT_JOB_LIMITS.sourcesMax
/** A search shorter than this lists the knowledge files without asking the search. */
export const SEARCH_MIN_CHARS = 2
/** How many of each list are shown. */
export const OPTIONS_PER_LIST = 20

export const sourceKey = (s: Pick<PickableSource, 'kind' | 'id'>) => `${s.kind}:${s.id}`

/** `picked` with `source` added, or taken away when it is there; never more than `SOURCES_MAX`. */
export function toggleSource(picked: readonly PickableSource[], source: PickableSource): PickableSource[] {
  const key = sourceKey(source)
  if (picked.some((p) => sourceKey(p) === key)) return picked.filter((p) => sourceKey(p) !== key)
  if (picked.length >= SOURCES_MAX) return [...picked]
  return [...picked, source]
}

/** What the request names: the picked sources, or nothing when there is none. */
export function sourcesBody(picked: readonly PickableSource[]): { sources?: AgentJobSource[] } {
  if (picked.length === 0) return {}
  return { sources: picked.slice(0, SOURCES_MAX).map((p) => ({ kind: p.kind, id: p.id }) as AgentJobSource) }
}

/** What the picker lists: the sources found, and whether a list failed (so what is shown may be incomplete). */
export interface PickableSources {
  items: PickableSource[]
  incomplete: boolean
  /** One of the lists has more that fit. */
  isMore: boolean
}

/** The sources a person may pick for `query` (trimmed), in the order shown, each once. */
export async function loadPickableSources(client: Pick<PlatformClient, 'call'>, ctx: { orgId: string; projectId: string; documentId?: string }, query: string): Promise<PickableSources> {
  const q = query.trim()
  const searching = [...q].length >= SEARCH_MIN_CHARS
  const nameQuery = searching ? { query: q.slice(0, 200) } : {}
  // each list on its own: one that fails (knowledge turned off, a slow service) leaves the others, and the picker says
  // its list may be incomplete; only when every one fails is the list said to have failed
  let failed = 0
  const orEmpty = <T,>(p: Promise<{ items: T[]; nextCursor: string | null }>): Promise<{ items: T[]; nextCursor: string | null }> =>
    p.catch(() => {
      failed += 1
      return { items: [], nextCursor: null }
    })
  const [projectFiles, orgFiles, found] = await Promise.all([
    orEmpty(client.call('specs.knowledge.project.list', { params: { orgId: ctx.orgId, projectId: ctx.projectId }, query: { limit: OPTIONS_PER_LIST, ...nameQuery } })),
    orEmpty(client.call('specs.knowledge.org.list', { params: { orgId: ctx.orgId }, query: { limit: OPTIONS_PER_LIST, inProject: ctx.projectId, ...nameQuery } })),
    searching ? orEmpty(client.call('specs.search.query', { params: { orgId: ctx.orgId }, query: { q, projectId: ctx.projectId, limit: OPTIONS_PER_LIST } })) : Promise.resolve({ items: [], nextCursor: null }),
  ])
  if (failed === (searching ? 3 : 2)) throw new Error('sources_unavailable')
  const out: PickableSource[] = []
  const seen = new Set<string>()
  const add = (s: PickableSource) => {
    const key = sourceKey(s)
    if (seen.has(key)) return
    seen.add(key)
    out.push(s)
  }
  for (const f of [...projectFiles.items, ...orgFiles.items])
    if (f.status === 'ready') add({ kind: 'knowledgeFile', id: f.id, label: f.name, originKey: f.projectId === null ? 'specs.agent.sources.origin.orgKnowledge' : 'specs.agent.sources.origin.projectKnowledge' })
  for (const hit of found.items) {
    // a skill tells the agent how to work: it is nothing to write from, though the search finds its text too
    if (hit.objectType === 'document' && hit.documentKind === 'skill') continue
    if (hit.objectType === 'document' && hit.documentId && hit.documentId !== ctx.documentId) add({ kind: 'document', id: hit.documentId, label: hit.specSlug ? `${hit.specSlug}: ${hit.title}` : hit.title, originKey: 'specs.agent.sources.origin.document' })
    else if (hit.objectType === 'work_item') add({ kind: 'workItem', id: hit.objectId, label: hit.anchor.key ? `${hit.anchor.key} ${hit.title}` : hit.title, originKey: 'specs.agent.sources.origin.workItem' })
  }
  return { items: out, incomplete: failed > 0, isMore: [projectFiles, orgFiles, found].some((list) => list.nextCursor !== null) }
}
