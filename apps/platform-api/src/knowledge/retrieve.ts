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
 * - SRC-6: a passage of a file copied from a document system is found by the people who may open it there and nobody else:
 *   the functions ask `knowledge_readable()` for the viewer, whoever `tx` is for.
 * - PostgreSQL full-text search, ranked by `ts_rank_cd`, at most 2 hits per file, linked files (`preferFileIds`) first.
 * - SRC-3.2: where a person may read more than 10,000 passages, at most 10,000 of the matches are ranked: those with the
 *   rarest words and those nearest to the start of their files (migration 0230_knowledge_search_many says which).
 *   A person's query needs every word (web search syntax: quotes, `or`, `-`); the agent's (`match: 'any'`, a spec's
 *   name, titles and text) needs one of its words, since a passage rarely holds them all, and the rank puts the closest
 *   first. The rank does not know how rare a word is, so among passages with the same score the rarest word comes first
 *   (0387_knowledge_search_ties).
 * - LNG-2: each passage is asked in the language it is written in, among those the organisation's passages use
 *   (`text-search/`, the function `knowledge_search_languages`, migration 0160): "Rechnung" finds "Rechnungen", and 請求書
 *   is found inside a sentence. An English passage is asked as it always was. While the kill switch
 *   `specs.search_languages` is off, every passage is.
 * - KB-2: each hit gives its file's folder path (`folderPath`, the folders' names from the top; empty for none).
 * - SRC-1: a hit in a file with a source gives the source's name, the original's address and state (origins.ts).
 * - DRD-1: a hit in a file with a reading report gives it (`readingReport`), so nobody takes the text for all of it.
 * - LNG-1.3: the question is asked by meaning too (meaning.ts, the function `knowledge_search_meaning`),
 *   with the same scopes, and both lists become one; each hit then says where it is from (`match`). The answer is the
 *   words' alone, as before, without a model or pgvector, while the kill switch `specs.knowledge_meaning` is off, for a
 *   phrase in quotes, and when the question's vector does not come in time.
 * - REG-2: files that another one replaces (copies/store.ts) come after all the others for a person, each with the file
 *   that counts. An agent gets the files that count alone (`searchCounting`), and how many others would have been there.
 * - TRC-3: so do withdrawn files, before the replaced ones, each with since when and why; an agent gets them when it asks.
 * - TRC-4: of the files that count, those that hold today come before those that hold no more or not yet, each with its days
 *   (`validity`): both can be what was asked for.
 * - SRC-15: a search for a model finds no file whose label keeps it from that model (the policy `kept_from_model`), and says
 *   which files would have been there (`kept`), so that they can be counted.
 * - KNW-3: somebody who searches in a project also finds what they keep for themselves in it (their private area, specs/private-areas/),
 *   marked `private`. It is a second search beside the first one, only for a reader whose own area the transaction sees and who has one: for
 *   everybody else the search is what it was, and what a model reads for others, a job and a service token find none of it.
 * - Each snippet is at most `maxChars / limit` characters, of a table the rows that were asked for (`snippet.ts`), and
 *   passes `redactSecretsInText` before it leaves, a second guard after the ingest's secret check.
 */
import type { OrgTx } from '@nexgile/db'
import { redactSecretsInText } from '@nexgile/shared/utils/redaction'
import type { KnowledgeFileRef, KnowledgeHit, KnowledgeMatch } from '@nexgile/platform-client'
import type { AppDeps } from '../http/deps.ts'
import { textArray } from '../modules/oauth/clients.ts'
import type { Counter, Histogram } from '../observability/metrics.ts'
import { knowledgeReadScopes, readerOfCaller, type KnowledgeCaller } from './authz.ts'
import { breakTags, unbreakTags } from './chunker.ts'
import { moreHits, type MatchesAsked, type MoreHits } from './outline/more-hits.ts'
import { outlinesOn } from './outline/switch.ts'
import { hitPassages } from './passages/store.ts'
import { passagesOn } from './passages/switch.ts'
import type { KnowledgeEmbedder } from '@nexgile/text-vectors/embedder'
import { vectorLiteral } from './embed/fill.ts'
import { fileFolderPaths } from './folders.ts'
import { hasReplaced, replacementsOf } from './copies/store.ts'
import { asksForMeaning, codesOf, createQuestionReader, holdsCode, LEAST_SIMILARITY, mergeHits, NEAREST, type QuestionReader } from './meaning.ts'
import { keepsAny, keptAmong } from './labels/kept.ts'
import { originFields, originsOf } from './origins.ts'
import { noteFilesOpened } from './private/opened.ts'
import { unchecked } from './readers/fresh.ts'
import type { KnowledgeReadScopes } from './shared/rule.ts'
import { stateMarksOf } from './states/read.ts'
import { trustOf } from './trust/read.ts'
import { validityMarksOf } from './validity/store.ts'
import { hasWithdrawn, withdrawnOf } from './withdrawals/store.ts'
import { findPrivateArea } from '../specs/private-areas/store.ts'
import { numberMarks } from '../text-search/numbers.ts'
import { anyWordQueries, questionQueries, type QuestionQueries } from '../text-search/store.ts'
import { anyRun, plainWords, readQuestion } from '../text-search/words.ts'
import { readingReportsOf } from './report-store.ts'
import { snippetOf } from './snippet.ts'
import { compareNames } from '../text-search/name-order.ts'

export type { KnowledgeHit }

/** What sets a file aside: another one counts instead (REG-2), or it was withdrawn (TRC-3). One that is both is `replaced`. */
export type SetAside = 'replaced' | 'withdrawn'
/** In the order a person reads them in, after the files that count. */
const SET_ASIDE = ['withdrawn', 'replaced'] as const satisfies readonly SetAside[]

export interface FoundCounting {
  /** TRC-8: with `more`, the first hit of a file says how many passages of it match beyond those shown, and where. */
  hits: Array<KnowledgeHit & { moreHits?: MoreHits }>
  /** How many files of each kind would have been among the hits. */
  leftOut: Record<SetAside, number>
  /** SRC-6.3: the sources that did not say just now who may open files that would have been among the hits. */
  notChecked: string[]
  /** SRC-15: the files that would have been among the hits, and that their label keeps from the model this is read for. */
  kept: string[]
}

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
  /** `searchCounting` only: also files of these kinds, after those that count. */
  include?: readonly SetAside[]
  /** `searchCounting` only: also what matches in each file beyond the hits (TRC-8). */
  more?: boolean
  /** `all` (default): every word of the query, as `websearch_to_tsquery` reads it; `any`: one of them (agent snippets). */
  match?: 'all' | 'any'
}

export interface KnowledgeRetriever {
  search(tx: OrgTx, input: KnowledgeSearchInput): Promise<KnowledgeHit[]>
  /** `search`, with what could not be shown. */
  answer(tx: OrgTx, input: KnowledgeSearchInput): Promise<Pick<FoundCounting, 'hits' | 'notChecked'>>
  /** Without the files that another one replaces, and those that were withdrawn, but for the kinds that `include` names. */
  searchCounting(tx: OrgTx, input: KnowledgeSearchInput): Promise<FoundCounting>
}

/** `c_ranked` of migration 0230_knowledge_search_many: how many passages a search by words ranks for each language. */
export const SEARCH_RANKED_PASSAGES = 10_000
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
  /** LNG-1.3: the search by meaning; absent: words alone. */
  meaning?: {
    questions: QuestionReader
    /** The kill switch `specs.knowledge_meaning` for the organisation. */
    enabled: (orgId: string) => boolean
    /** Searches that could ask by meaning, by what came of it. */
    results?: Pick<Counter, 'inc'>
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** One place that a search looks in; `isPrivate`: the reader's own private area. */
interface Place {
  scopes: KnowledgeReadScopes
  isPrivate: boolean
}

/** What is asked in each place, read once. */
interface Question {
  query: string
  limit: number
  maxChars: number
  prefer: readonly string[]
  any: boolean
  words: QuestionQueries | null
  languages: boolean
  /** What the model makes of the question; null: it is not asked by meaning. */
  meaning: ReturnType<QuestionReader['read']> | null
}

/** The hits of one place with the rows they were made of, in the same order. */
interface Found {
  hits: KnowledgeHit[]
  leftOut: FoundCounting['leftOut']
  rows: readonly KnowledgeHitRow[]
  /** What was asked of PostgreSQL. */
  asked: MatchesAsked
  notChecked: string[]
  kept: string[]
}

interface AskInput {
  scopes: KnowledgeReadScopes
  prefer: readonly string[]
  languages: boolean
  /** What sets a file aside here, and which files are asked for: those that count, or those of one kind; null: all of them. */
  aside: readonly SetAside[]
  standing: 'counts' | SetAside | null
}

/** The hits by words, those of preferred files first, then the best of each file by rank. */
async function byWords(tx: OrgTx, questions: QuestionQueries | null, { scopes, prefer, languages, aside, standing }: AskInput, limit: number): Promise<KnowledgeHitRow[]> {
  if (!questions) return []
  // A function (migration 0387_knowledge_search_ties, after SRC-15's 0333, SRC-8's 0320, 0274_knowledge_search_once, SRC-6's 0269, SCP-2's 0257, TRC-3's 0249, SRC-3.2's 0230, REG-2's 0209, LNG-2's 0160 and SAG-02's 0072), run so the GIN indexes serve `@@`; it reads only rows of
  // this transaction's organisation (app.org_id), and the scopes say which files.
  return tx.named('knowledge.search')<KnowledgeHitRow>`
    select k.file_id as "fileId", k.name, k.version, k.project_id as "projectId", k.heading_path as "headingPath", k.text, k.score::float8 as score
    from knowledge_search_languages(
      ${questions.english}::tsquery, ${languages ? questions.configs : null}::text[], ${languages ? questions.queries : null}::text[]::tsquery[],
      ${scopes.org}, ${scopes.projectId}::uuid, ${textArray(prefer)}::uuid[], ${HITS_PER_FILE}, ${limit}, ${textArray(aside)}::text[], ${standing}::text
    ) k`
}

/** The passages nearest to the question, by the same rights; the least similar ones are left out. */
async function byMeaning(tx: OrgTx, model: string, vector: Float32Array, { scopes, aside, standing }: AskInput): Promise<KnowledgeHitRow[]> {
  return tx.named('knowledge.search_meaning')<KnowledgeHitRow>`
    select k.file_id as "fileId", k.name, k.version, k.project_id as "projectId", k.heading_path as "headingPath", k.text, k.similarity::float8 as score
    from knowledge_search_meaning(${model}, ${vectorLiteral(vector)}::real[], ${scopes.org}, ${scopes.projectId}::uuid, ${NEAREST}, ${LEAST_SIMILARITY}::real, ${textArray(aside)}::text[], ${standing}::text) k`
}

/**
 * One list of both, as `mergeHits` orders it. A question that names a code beside other words also asks for the code
 * alone: no passage may have all the words of "What does ERR-4711 mean?".
 */
async function byBoth(tx: OrgTx, asked: { query: string; any: boolean; model: string; vector: Float32Array }, words: readonly KnowledgeHitRow[], ask: AskInput, limit: number): Promise<KnowledgeHitRow[]> {
  const near = await byMeaning(tx, asked.model, asked.vector, ask)
  const codes = codesOf(asked.query)
  const exact = codes.length > 0 && !asked.any ? await byWords(tx, await questionQueries(tx, readQuestion(codes.map((code) => `"${code}"`).join(' or ')), { asWritten: false }), ask, NEAREST) : []
  return mergeHits({
    words: [...words.toSorted((a, b) => b.score - a.score), ...exact],
    meaning: near,
    key: (r) => [r.fileId, ...r.headingPath, r.text].join('\n'),
    file: (r) => r.fileId,
    prefer: ask.prefer,
    code: (r) => codes.length > 0 && holdsCode([r.name, ...r.headingPath, unbreakTags(r.text)].join('\n'), codes),
    perFile: HITS_PER_FILE,
    limit,
  }).map(({ hit, match, score }) => ({ ...hit, match, score }))
}

/** One reader a model, for every retriever of this service: they share the last questions and one look at the database. */
const readers = new WeakMap<KnowledgeEmbedder, QuestionReader>()
function readerOf(embedder: KnowledgeEmbedder): QuestionReader {
  const known = readers.get(embedder)
  if (known) return known
  const reader = createQuestionReader(embedder)
  readers.set(embedder, reader)
  return reader
}

/** The search as platform-api's routes, tools and agent jobs use it: with the service's switches, metrics and model. */
export function knowledgeRetrieverOf(deps: Pick<AppDeps, 'metrics' | 'flags' | 'embedder'>, route: SearchRoute): KnowledgeRetriever {
  return createPgKnowledgeRetriever({
    route,
    seconds: deps.metrics.knowledgeSearchSeconds,
    languages: (orgId) => deps.flags.isEnabled('specs.search_languages', { orgId }),
    ...(deps.embedder ? { meaning: { questions: readerOf(deps.embedder), enabled: (orgId: string) => deps.flags.isEnabled('specs.knowledge_meaning', { orgId }), results: deps.metrics.knowledgeSearchMeaning } } : {}),
  })
}

/**
 * Where the search looks: what the viewer may read of the organisation and the project (`knowledgeReadScopes`), and then their own private
 * area in it (KNW-3), where this transaction shows it to them (`OrgTx.privateAreas`).
 */
async function placesOf(tx: OrgTx, { viewerId, projectId }: Pick<KnowledgeSearchInput, 'viewerId' | 'projectId'>): Promise<Place[]> {
  const scopes = await knowledgeReadScopes(tx, viewerId, projectId)
  const places: Place[] = scopes.org || scopes.projectId ? [{ scopes, isPrivate: false }] : []
  const reader = readerOfCaller(viewerId)
  if (!projectId || typeof reader !== 'object' || typeof tx.privateAreas !== 'object' || tx.privateAreas.userId !== reader.userId) return places
  const area = await findPrivateArea(tx, projectId, reader.userId)
  if (!area) return places
  // the area's own right: who left the project does not find what they kept in it
  const own = await knowledgeReadScopes(tx, viewerId, area.id)
  return own.projectId ? [...places, { scopes: { org: false, projectId: own.projectId }, isPrivate: true }] : places
}

/** In which part of a place's list a hit stands: `find` puts them in this order. */
function partOf(hit: KnowledgeHit, preferred: ReadonlySet<string>): number {
  if (hit.replacedBy) return 4
  if (hit.withdrawn) return 3
  if (hit.validity && hit.validity.holds !== 'now') return 2
  return preferred.has(hit.fileId) ? 0 : 1
}

/** The places' lists as one, each in its own order: of the hits that are next in line, the better one comes first. */
function oneList<Hit extends KnowledgeHit>(lists: readonly Hit[][], { limit, preferFileIds }: Pick<KnowledgeSearchInput, 'limit' | 'preferFileIds'>): Hit[] {
  if (lists.length < 2) return lists[0] ?? []
  const preferred = new Set(preferFileIds)
  const rest = lists.map((list) => [...list])
  const out: Hit[] = []
  while (out.length < hitsAsked(limit)) {
    const next = rest.filter((list) => list.length > 0).sort(([a], [b]) => partOf(a!, preferred) - partOf(b!, preferred) || b!.score - a!.score)[0]?.shift()
    if (!next) break
    out.push(next)
  }
  return out
}

const hitsAsked = (limit: number | undefined): number => Math.max(1, Math.min(MAX_SEARCH_LIMIT, Math.trunc(limit ?? DEFAULT_SEARCH_LIMIT)))
const sourcesOf = (found: readonly Found[]): string[] => [...new Set(found.flatMap((f) => f.notChecked))].sort(compareNames)

/** A passage as a search found it, before it is shown. */
export interface KnowledgeHitRow {
  fileId: string
  name: string
  version: number
  projectId: string | null
  headingPath: string[]
  text: string
  score: number
  match?: KnowledgeMatch
}

/**
 * What a hit says beside its words: where its file is filed (KB-2), how it was read (DRD-1), where it comes from (SRC-1), what counts instead
 * of it (REG-2) and how it stands. The caller has asked whether the reader may see these files now (`unchecked`).
 */
export async function knowledgeHitsOf(
  tx: OrgTx,
  rows: readonly KnowledgeHitRow[],
  { query, each, replacements, isPrivate }: { query: string; each: number; replacements: ReadonlyMap<string, KnowledgeFileRef>; isPrivate(row: KnowledgeHitRow): boolean },
): Promise<KnowledgeHit[]> {
  const fileIds = rows.map((r) => r.fileId)
  const folders = await fileFolderPaths(tx, fileIds)
  const reports = await readingReportsOf(tx, rows)
  const origins = await originsOf(tx, fileIds)
  const states = await stateMarksOf(tx, fileIds)
  const levels = await trustOf(tx, fileIds)
  return rows.map((r) => ({
    fileId: r.fileId,
    name: r.name,
    version: r.version,
    projectId: r.projectId,
    folderPath: folders.get(r.fileId) ?? [],
    headingPath: r.headingPath,
    snippet: redactSecretsInText(snippetOf(unbreakTags(r.text), each, query)),
    score: Number(r.score),
    ...(r.match ? { match: r.match } : {}),
    ...(reports.has(r.fileId) ? { readingReport: reports.get(r.fileId)! } : {}),
    ...(replacements.has(r.fileId) ? { replacedBy: replacements.get(r.fileId)! } : {}),
    ...(states.has(r.fileId) ? { documentState: states.get(r.fileId)! } : {}),
    ...(levels.has(r.fileId) ? { trust: levels.get(r.fileId)! } : {}),
    ...originFields(origins.get(r.fileId)),
    ...(isPrivate(r) ? { private: true as const } : {}),
  }))
}

export function createPgKnowledgeRetriever(options: RetrieverOptions = {}): KnowledgeRetriever {
  /** The question as each place is asked it; null for one without words. */
  async function questionOf(tx: OrgTx, input: KnowledgeSearchInput): Promise<Question | null> {
    // PostgreSQL's text takes no NUL
    const query = input.query.replaceAll('\0', ' ').trim().slice(0, QUERY_MAX_CHARS)
    if (!query) return null
    const limit = hitsAsked(input.limit)
    const maxChars = Math.max(limit, Math.trunc(input.maxChars ?? DEFAULT_SEARCH_MAX_CHARS))
    const prefer = (input.preferFileIds ?? []).filter((id) => UUID.test(id)).slice(0, 100)
    const any = input.match === 'any'
    const { meaning } = options
    // the model reads the question while PostgreSQL looks for its words
    const asked = meaning?.enabled(tx.orgId) && asksForMeaning(query, any ? 'any' : 'all') && (await meaning.questions.ready(tx)) ? meaning.questions.read(query) : null
    const words = any ? await anyWordQueries(tx, breakTags(`${plainWords(query) ?? query} ${numberMarks(query).join(' ')}`), anyRun(query)) : await questionQueries(tx, readQuestion(query), { asWritten: false })
    return { query, limit, maxChars, prefer, any, words, languages: options.languages?.(tx.orgId) ?? true, meaning: asked }
  }

  async function find(tx: OrgTx, viewerId: KnowledgeSearchInput['viewerId'], { query, limit, maxChars, prefer, any, words: questions, languages, meaning: asked }: Question, { scopes, isPrivate }: Place, include: readonly SetAside[]): Promise<Found> {
    const { meaning } = options
    const has: Record<SetAside, boolean> = { replaced: await hasReplaced(tx, scopes), withdrawn: await hasWithdrawn(tx, scopes) }

    const aside = SET_ASIDE.filter((kind) => has[kind])
    async function read(standing: AskInput['standing'], most: number): Promise<KnowledgeHitRow[]> {
      const ask: AskInput = { scopes, prefer, languages, aside, standing }
      const words = await byWords(tx, questions, ask, asked ? NEAREST : most)
      const vector = await asked
      if (!vector) return words
      if (!('vector' in vector)) return words.slice(0, most).map((r) => ({ ...r, match: 'words' }))
      return byBoth(tx, { query, any, model: meaning!.questions.model, vector: vector.vector }, words, ask, most)
    }

    // with something to leave out, first everything: to say how much was, and mostly that is the answer
    const counts = aside.some((kind) => !include.includes(kind))
    let rows = await read(aside.length > 0 && !counts ? 'counts' : null, limit)
    const leftOut: FoundCounting['leftOut'] = { replaced: 0, withdrawn: 0 }
    let replacements = new Map<string, KnowledgeFileRef>()
    if (counts) {
      const fileIds = [...new Set(rows.map((r) => r.fileId))]
      const replaced = has.replaced ? await replacementsOf(tx, fileIds) : replacements
      const withdrawn = has.withdrawn ? await withdrawnOf(tx, fileIds) : new Map<string, unknown>()
      leftOut.replaced = include.includes('replaced') ? 0 : replaced.size
      leftOut.withdrawn = include.includes('withdrawn') ? 0 : fileIds.filter((id) => withdrawn.has(id) && !replaced.has(id)).length
      if (replaced.size > 0 || withdrawn.size > 0) rows = await read('counts', limit)
    }
    // what holds today first; nothing is left out for its days
    const validity = await validityMarksOf(tx, rows.map((r) => r.fileId))
    const holds = (r: KnowledgeHitRow) => (validity.get(r.fileId)?.holds ?? 'now') === 'now'
    if (validity.size > 0) rows = [...rows.filter(holds), ...rows.filter((r) => !holds(r))]
    for (const kind of aside) {
      if (!include.includes(kind) || rows.length >= limit) continue
      const more = await read(kind, limit - rows.length)
      if (kind === 'replaced') replacements = await replacementsOf(tx, more.map((r) => r.fileId))
      rows = [...rows, ...more]
    }
    // SRC-15: the same search without the model, for the ids of what it does not get
    const kept = (await keepsAny(tx)) ? await keptAmong(tx, (await tx.readForModel(null, () => read(counts ? 'counts' : null, limit))).map((r) => r.fileId)) : []

    // SRC-6.3: words of a file only when its source said lately who may open it
    const reader = readerOfCaller(viewerId)
    const late = await unchecked(tx, reader, rows.map((r) => r.fileId))
    rows = rows.filter((r) => !late.has(r.fileId))
    // KNW-3: who is shown words of a file has opened it
    await noteFilesOpened(tx, typeof reader === 'string' ? null : reader.userId, [...new Set(rows.map((r) => r.fileId))])

    const hits = await knowledgeHitsOf(tx, rows, { query, each: Math.max(1, Math.floor(maxChars / limit)), replacements, isPrivate: () => isPrivate })
    return { hits, leftOut, rows, asked: { questions, languages, scopes }, notChecked: [...new Set(late.values())].filter((source) => source !== null).sort(compareNames), kept }
  }

  /** What each place answers, one after the other in the reader's transaction, and how long all of it took. */
  async function timed(tx: OrgTx, input: KnowledgeSearchInput, include: readonly SetAside[]): Promise<Found[]> {
    const started = performance.now()
    try {
      const places = await placesOf(tx, input)
      const question = places.length === 0 ? null : await questionOf(tx, input)
      if (!question) return []
      const found: Found[] = []
      for (const place of places) found.push(await find(tx, input.viewerId, question, place, include))
      const vector = await question.meaning
      if (vector) options.meaning!.results?.inc({ route: options.route ?? 'rest', result: 'vector' in vector ? 'used' : vector.without })
      return found
    } finally {
      options.seconds?.observe({ route: options.route ?? 'rest' }, (performance.now() - started) / 1000)
    }
  }

  // SRC-6: whoever asks, a search reads as its viewer
  const answer: KnowledgeRetriever['answer'] = (tx, input) =>
    tx.readFilesAs(readerOfCaller(input.viewerId), async () => {
      const found = await timed(tx, input, SET_ASIDE)
      const lists: KnowledgeHit[][] = []
      for (const { hits, rows } of found) {
        const passages = passagesOn(tx.orgId) ? await hitPassages(tx, rows) : []
        lists.push(hits.map((hit, i) => (passages[i] ? { ...hit, passage: passages[i] } : hit)))
      }
      return { hits: oneList(lists, input), notChecked: sourcesOf(found) }
    })

  /** TRC-8: the first hit of each file with how many of its passages match beyond those shown. */
  async function withMore(tx: OrgTx, { hits, rows, asked }: Found): Promise<FoundCounting['hits']> {
    if (hits.length === 0) return []
    const passages = await hitPassages(tx, rows)
    const more = await moreHits(tx, asked, rows.map((r, i) => ({ fileId: r.fileId, passage: passages[i] })))
    const first = new Set<string>()
    return hits.map((hit) => {
      const beyond = first.has(hit.fileId) ? undefined : more.get(hit.fileId)
      first.add(hit.fileId)
      return beyond ? { ...hit, moreHits: beyond } : hit
    })
  }

  return {
    answer,
    search: async (tx, input) => (await answer(tx, input)).hits,
    searchCounting: (tx, input) =>
      tx.readFilesAs(readerOfCaller(input.viewerId), async () => {
        const found = await timed(tx, input, input.include ?? [])
        const lists: Array<FoundCounting['hits']> = []
        for (const place of found) lists.push(input.more && outlinesOn(tx.orgId) ? await withMore(tx, place) : place.hits)
        const leftOut = (kind: SetAside) => found.reduce((n, f) => n + f.leftOut[kind], 0)
        return { hits: oneList(lists, input), leftOut: { replaced: leftOut('replaced'), withdrawn: leftOut('withdrawn') }, notChecked: sourcesOf(found), kept: found.flatMap((f) => f.kept) }
      }),
  }
}
