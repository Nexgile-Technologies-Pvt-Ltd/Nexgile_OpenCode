/**
 * Retrieval of knowledge passages (SAG-02 step 6): the one search the REST route, HND-01's MCP tools and SAG-01's
 * agent snippets share.
 *
 * - Permissions first, never after: the viewer's `knowledge.read` decides which files the query may touch (the
 *   organisation's own files for every member, the project's files for anyone with a role on it) before it runs; a
 *   viewer with neither gets no hits. `tx` is PLT-02's `withOrg` transaction; the query runs in a
 *   security definer function (first migration 0072's `knowledge_search`), which reads only rows whose `org_id` is that transaction's
 *   `app.org_id`, the org_isolation policy's own condition, so the GIN index can serve `@@` (under row-level security
 *   it cannot: `@@` is not leakproof).
 * - PostgreSQL full-text search, ranked by `ts_rank_cd`, at most 2 hits per file, linked files (`preferFileIds`) first.
 *   A person's query needs every word (web search syntax: quotes, `or`, `-`); the agent's (`match: 'any'`, a spec's
 *   name, titles and text) needs one of its words, since a passage rarely holds them all, and the rank puts the closest
 *   first.
 * - LNG-2: each passage is asked in the language it is written in, among those the organisation's passages use
 *   (`text-search/`, the function `knowledge_search_languages`, migration 0160): "Rechnung" finds "Rechnungen", and 請求書
 *   is found inside a sentence. An English passage is asked as it always was. While the kill switch
 *   `specs.search_languages` is off, every passage is.
 * - KB-2: each hit gives its file's folder path (`folderPath`, the folders' names from the top; empty for none).
 * - SRC-1: a hit in a file with a source gives the source's name, the original's address and state (origins.ts).
 * - DRD-1: a hit in a file with a reading report gives it (`readingReport`), so nobody takes the text for all of it.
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
import { knowledgeReadScopes, type KnowledgeCaller } from './authz.ts'
import { breakTags, unbreakTags } from './chunker.ts'
import { fileFolderPaths } from './folders.ts'
import { originFields, originsOf } from './origins.ts'
import { anyWordQueries, questionQueries } from '../text-search/store.ts'
import { anyRun, plainWords, readQuestion } from '../text-search/words.ts'
import { readingReportsOf } from './report-store.ts'

export type { KnowledgeHit }

export interface KnowledgeSearchInput {
  /** The project searched from: its files and the organisation's. Without it, the organisation's files only. */
  projectId?: string
  /** Whose permissions apply (the person who asked; SRC-1: or a service token's own role). */
  viewerId: string | KnowledgeCaller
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
  /** The kill switch `specs.search_languages` for the organisation (LNG-2); absent: on. */
  languages?: (orgId: string) => boolean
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
        const any = input.match === 'any'
        const questions = any ? await anyWordQueries(tx, breakTags(plainWords(query) ?? query), anyRun(query)) : await questionQueries(tx, readQuestion(query), { asWritten: false })
        if (!questions) return []
        const languages = options.languages?.(tx.orgId) ?? true
        // A function (migration 0160, after SAG-02's 0072), run so the GIN indexes serve `@@`; it reads only rows of
        // this transaction's organisation (app.org_id), and the scopes above say which files.
        const rows = await tx.named('knowledge.search')<HitRow>`
          select k.file_id as "fileId", k.name, k.version, k.project_id as "projectId", k.heading_path as "headingPath", k.text, k.score::float8 as score
          from knowledge_search_languages(
            ${questions.english}::tsquery, ${languages ? questions.configs : null}::text[], ${languages ? questions.queries : null}::text[]::tsquery[],
            ${scopes.org}, ${scopes.projectId}::uuid, ${textArray(prefer)}::uuid[], ${HITS_PER_FILE}, ${limit}
          ) k`
        const each = Math.max(1, Math.floor(maxChars / limit))
        // KB-2: where each file is filed (the names of its folders from the top)
        const folders = await fileFolderPaths(tx, rows.map((r) => r.fileId))
        const reports = await readingReportsOf(tx, rows)
        const origins = await originsOf(tx, rows.map((r) => r.fileId))
        return rows.map((r) => ({
          fileId: r.fileId,
          name: r.name,
          version: r.version,
          projectId: r.projectId,
          folderPath: folders.get(r.fileId) ?? [],
          headingPath: r.headingPath,
          snippet: redactSecretsInText(cutSnippet(unbreakTags(r.text), each)),
          score: Number(r.score),
          ...(reports.has(r.fileId) ? { readingReport: reports.get(r.fileId)! } : {}),
          ...originFields(origins.get(r.fileId)),
        }))
      } finally {
        options.seconds?.observe({ route: options.route ?? 'rest' }, (performance.now() - started) / 1000)
      }
    },
  }
}
