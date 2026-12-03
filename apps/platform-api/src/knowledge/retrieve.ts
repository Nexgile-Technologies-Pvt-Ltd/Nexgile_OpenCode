/**
 * Retrieval of knowledge passages (SAG-02 step 6): the one search the REST route, HND-01's MCP tools and SAG-01's
 * agent snippets share.
 *
 * - Permissions first, never after: the viewer's `knowledge.read` decides which files the query may touch (the
 *   organisation's own files for every member, the project's files for anyone with a role on it) before it runs; a
 *   viewer with neither gets no hits. `tx` is PLT-02's `withOrg` transaction, so row-level security keeps every row
 *   in the organisation as well.
 * - PostgreSQL full-text search: `websearch_to_tsquery('english', query)` against the chunks' generated `tsv`,
 *   ranked by `ts_rank_cd`, at most 2 hits per file, linked files (`preferFileIds`) first. A person's query needs
 *   every word (web search syntax: quotes, `or`, `-`); the agent's (`match: 'any'`, a spec's name, titles and text)
 *   needs one of its words, since a passage rarely holds them all, and the rank puts the closest first.
 * - Each snippet is at most `maxChars / limit` characters and passes `redactSecretsInText` before it leaves, a second
 *   guard after the ingest's secret check.
 *
 * The interface leaves room for an embeddings retriever later (out of scope here).
 */
import type { OrgTx } from '@nexgile/db'
import { redactSecretsInText } from '@nexgile/shared/utils/redaction'
import type { KnowledgeHit } from '@nexgile/platform-client'
import { textArray } from '../modules/oauth/clients.ts'
import type { Histogram } from '../observability/metrics.ts'
import { knowledgeReadScopes } from './authz.ts'

export type { KnowledgeHit }

export interface KnowledgeSearchInput {
  /** The project searched from: its files and the organisation's. Without it, the organisation's files only. */
  projectId?: string
  /** Whose permissions apply (the person who asked). */
  viewerId: string
  query: string
  /** Hits, 1 to 20 (default 8). */
  limit?: number
  /** Characters of all snippets together (default 6,000); each snippet gets `maxChars / limit`. */
  maxChars?: number
  /** Files linked to the target (step 8): their hits come first. */
  preferFileIds?: readonly string[]
  /** `all` (default): every word of the query, as `websearch_to_tsquery` reads it; `any`: one of them (agent snippets). */
  match?: 'all' | 'any'
}

export interface KnowledgeRetriever {
  search(tx: OrgTx, input: KnowledgeSearchInput): Promise<KnowledgeHit[]>
}

export const DEFAULT_SEARCH_LIMIT = 8
export const MAX_SEARCH_LIMIT = 20
export const DEFAULT_SEARCH_MAX_CHARS = 6000
export const HITS_PER_FILE = 2
/** Words of a query PostgreSQL reads (a longer query is cut, never refused here). */
const QUERY_MAX_CHARS = 500

/** Where the search was asked from (`knowledge_search_seconds{route}`). */
export type SearchRoute = 'rest' | 'mcp' | 'agent'

export interface RetrieverOptions {
  route?: SearchRoute
  seconds?: Pick<Histogram, 'observe'>
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** `text` cut to at most `max` characters, at a space when there is one near the end, with an ellipsis. */
export function cutSnippet(text: string, max: number): string {
  const flat = text.trim()
  if (flat.length <= max) return flat
  if (max <= 1) return flat.slice(0, Math.max(0, max))
  const room = flat.slice(0, max - 1)
  const space = room.lastIndexOf(' ')
  return `${space > room.length * 0.6 ? room.slice(0, space) : room}…`
}

interface HitRow {
  fileId: string
  name: string
  version: number
  projectId: string | null
  headingPath: string[]
  text: string
  score: number
}

export function createPgKnowledgeRetriever(options: RetrieverOptions = {}): KnowledgeRetriever {
  return {
    async search(tx, input) {
      const started = performance.now()
      try {
        const query = input.query.trim().slice(0, QUERY_MAX_CHARS)
        const limit = Math.max(1, Math.min(MAX_SEARCH_LIMIT, Math.trunc(input.limit ?? DEFAULT_SEARCH_LIMIT)))
        const maxChars = Math.max(limit, Math.trunc(input.maxChars ?? DEFAULT_SEARCH_MAX_CHARS))
        if (!query) return []
        const scopes = await knowledgeReadScopes(tx, input.viewerId, input.projectId)
        if (!scopes.org && !scopes.projectId) return []
        const prefer = (input.preferFileIds ?? []).filter((id) => UUID.test(id)).slice(0, 100)
        const rows = await tx.named('knowledge.search')<HitRow>`
          with q as (
            select case when ${input.match === 'any'}
              then nullif(replace(plainto_tsquery('english', ${query})::text, ' & ', ' | '), '')::tsquery
              else websearch_to_tsquery('english', ${query}) end as query
          ),
          ranked as (
            select c.file_id, c.version, c.heading_path, c.text, ts_rank_cd(c.tsv, q.query) as score,
              row_number() over (partition by c.file_id order by ts_rank_cd(c.tsv, q.query) desc, c.ordinal) as n
            from knowledge_chunks c, q
            where c.org_id = ${tx.orgId} and c.tsv @@ q.query
              and ((${scopes.org} and c.project_id is null) or (c.project_id = ${scopes.projectId}::uuid))
          )
          select r.file_id as "fileId", f.name, r.version, f.project_id as "projectId", r.heading_path as "headingPath", r.text, r.score::float8 as score
          from ranked r join knowledge_files f on f.id = r.file_id and f.org_id = ${tx.orgId}
          where r.n <= ${HITS_PER_FILE} and f.status in ('ready', 'uploading', 'processing')
          order by (r.file_id = any(${textArray(prefer)}::uuid[])) desc, r.score desc, r.file_id, r.n
          limit ${limit}`
        const each = Math.max(1, Math.floor(maxChars / limit))
        return rows.map((r) => ({
          fileId: r.fileId,
          name: r.name,
          version: r.version,
          projectId: r.projectId,
          headingPath: r.headingPath,
          snippet: redactSecretsInText(cutSnippet(r.text, each)),
          score: Number(r.score),
        }))
      } finally {
        options.seconds?.observe({ route: options.route ?? 'rest' }, (performance.now() - started) / 1000)
      }
    },
  }
}
