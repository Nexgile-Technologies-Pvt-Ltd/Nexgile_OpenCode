/**
 * SPC-14 steps 3 and 4: the search, shared by the REST route (`specs.search.query`) and HND-01's MCP tool
 * `search_specs`.
 *
 * - Permissions first, never after: the projects the viewer can view are read in this transaction (SPC-01's rule,
 *   `viewableProjectCondition`: organisation owners and admins see every live project, anyone else the
 *   organisation-wide ones and those they have a role on; the view-only organisation role is a viewer), and the search
 *   reads only their chunks. Nothing is cached, so someone removed from a project stops finding it on their next search.
 *   A project asked for by id that the viewer cannot view is `SpecsSearchNotFound` (404, as for any project).
 * - The words, as `websearch_to_tsquery` reads them, stemmed and as written. LNG-2: each passage is asked in the
 *   language it is written in, among those the organisation's passages use, and runs of Chinese, Japanese, Korean and
 *   Thai by pairs of characters (`text-search/`); English passages are asked as they always were, and every passage is
 *   while the kill switch `specs.search_languages` is off. A query with no word an index can find (only stop words,
 *   punctuation, emoji, or only excluded words) answers an empty page without searching.
 * - Nothing holds all of the words, and the caller takes less (`partly`): the passages that hold the most of them (`someWords`).
 * - The filters of the box (`parseSpecsSearchQuery`) narrow the object types, projects, specs, document kinds, item
 *   statuses and assignee, and thread state; ones that cannot all hold answer an empty page.
 * - DPH-1: the number of a criterion typed alone (`AC-CHK-003.2`) goes first, although no text says it: criteria are counted.
 * - SGN-4: a result of a programme says its name, and the name of a programme typed alone puts its documents first.
 * - The search runs in the `spec_search_languages` function (migration 0160, after 0076's `spec_search`) with `statement_timeout` 3 s; a slower one throws
 *   `DbStatementTimeoutError`, which the route answers 503.
 *
 * Every value is a bound parameter; the query text is never part of the SQL.
 */
import { isDbUnavailable, type OrgTx, type SpecProjectKind } from '@nexgile/db'
import {
  encodeSpecsSearchCursor,
  openPointKey,
  parseSpecsSearchQuery,
  SPECS_SEARCH_LIMITS,
  SPECS_SEARCH_OBJECT_TYPES,
  type SpecsSearchAnchor,
  type SpecsSearchCursor,
  type SpecsSearchDocumentKind,
  type SpecsSearchFilters,
  type SpecsSearchNamed,
  type SpecsSearchNamedKind,
  type SpecsSearchObjectType,
  type SpecsSearchResult,
} from '@nexgile/platform-client'
import { NOT_YET } from '@nexgile/spec-model/places'
import { parseStableCriterionId } from '@nexgile/spec-model/requirement-ids'
import { sourceAnchorsOf } from '@nexgile/spec-model/source-anchors'
import type { Who } from '../../authz/own-roles.ts'
import { viewableProjectCondition, wholeProjectCondition } from '../authz.ts'
import { placeProject, statesInPlace } from '../places/store.ts'
import { findMarks, markedSnippet } from '../../text-search/highlight.ts'
import { begunQueries, questionQueries, someWords, type QuestionQueries, type SomeWords } from '../../text-search/store.ts'
import { readQuestion, someWordsQuestion, type Question } from '../../text-search/words.ts'
import { corrected, titlesOf, wordsOfTitles } from './instead.ts'
import { MARK_END, MARK_START, snippetMarks } from './marks.ts'
import { thingsNamed } from './named.ts'
import { canBeName, mayHold, namesSpec, plainName } from './names.ts'

/** Who searches: a person (their project roles count), or a service token (`userId` null: its organisation role only). */
export interface SpecsSearchViewer {
  userId: string | null
  who: Who
}

/** The object types whose own switch is off for the caller: the search answers none of them. */
export function hiddenSearchTypes(isOn: (flag: 'specs.tests' | 'specs.open_points') => boolean): SpecsSearchObjectType[] {
  return [...(isOn('specs.tests') ? [] : ['test_case' as const]), ...(isOn('specs.open_points') ? [] : ['open_point' as const])]
}

export interface SpecsSearchInput {
  q: string
  projectId?: string
  type?: SpecsSearchObjectType
  /** One of a project's places (RPL-7): only that project, and each result of a feature document with its state there. */
  placeId?: string
  /** Object types left out whatever the query asks (`hiddenSearchTypes`). */
  without?: readonly SpecsSearchObjectType[]
  cursor?: SpecsSearchCursor | null
  limit?: number
  /** When nothing holds all of the words, what holds the most of them. A further page of these says so in its cursor. */
  partly?: boolean
}

export interface SpecsSearchOptions {
  /** Test hook (AC13): seconds of `pg_sleep` added to the search statement. */
  sleepSeconds?: number
  /** The kill switch `specs.search_languages` for the organisation (LNG-2); absent: on. */
  languages?: boolean
  /**
   * Also what has the typed words as its name (`named.ts`), without these kinds (`thingsOff`), and with nothing found the search
   * that a mistyped one was meant to be (`instead.ts`), unless this is that one (`isAgain`). Absent: neither is looked for.
   */
  named?: { without: readonly SpecsSearchNamedKind[]; isAgain?: boolean }
}

export interface SpecsSearchAnswer {
  items: SpecsSearchResult[]
  /** With `options.named`, on the first page. */
  named?: SpecsSearchNamed[]
  /** With `options.named`, when nothing was found: the same search with its mistyped words as they are written here. */
  instead?: string
  /** Nothing holds all of the words: `items` hold some of them (`SpecsSearchInput.partly`). */
  partly?: true
  nextCursor: string | null
  /** Why nothing was searched: no word to search, or filters that leave nothing. */
  skipped?: 'no_words' | 'no_scope'
}

/** A project the viewer cannot view, asked for by id (404). */
export class SpecsSearchNotFound extends Error {
  override readonly name = 'SpecsSearchNotFound'
}

export const ITEM_KEY = /^[A-Za-z][A-Za-z0-9]{1,5}-\d{1,6}$/
/** The key of an item, a test case or an open point as people also type it: `SHOP 5`. */
const SPACED_KEY = /^([A-Za-z][A-Za-z0-9]{1,5}) ([1-9]\d{0,5})$/
export const SPEC_SLUG = /^[a-z0-9][a-z0-9-]{0,63}$/
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** A PostgreSQL array literal of ids (each checked) or of plain words (each quoted). */
export const uuids = (ids: readonly string[]): string => {
  for (const id of ids) if (!UUID.test(id)) throw new TypeError('spec search: not an id')
  return `{${ids.join(',')}}`
}
export const texts = (values: readonly string[]): string => `{${values.map((v) => `"${v.replace(/["\\]/g, (c) => `\\${c}`)}"`).join(',')}}`

/** The object types left once the `type` parameter and every filter that implies one are applied. */
export function searchTypes(type: SpecsSearchObjectType | undefined, f: SpecsSearchFilters): SpecsSearchObjectType[] {
  let types: SpecsSearchObjectType[] = [...SPECS_SEARCH_OBJECT_TYPES]
  const keep = (allowed: readonly SpecsSearchObjectType[]) => {
    types = types.filter((t) => allowed.includes(t))
  }
  if (type) keep([type])
  if (f.types) keep(f.types)
  if (f.kinds) keep(['document', 'comment'])
  if (f.statuses || f.assigneeMe) keep(['work_item'])
  if (f.threadStates) keep(['comment'])
  return types
}

/**
 * The document kinds a `kind:` filter keeps. `kind:design` is every design of the project: a spec's, and the documents
 * of the Design page, which are stored as `system_design` and have a filter of their own beside it.
 */
export function documentKindsOf(kinds: readonly SpecsSearchDocumentKind[]): SpecsSearchDocumentKind[] {
  return [...new Set(kinds.flatMap((kind): SpecsSearchDocumentKind[] => (kind === 'design' ? ['design', 'system_design'] : [kind])))]
}

export interface ProjectRow {
  id: string
  key: string
  name: string
  kind: SpecProjectKind
  updatedAt: Date
  /** They see all of it as a member; false: only the parts they work on (SGN-7), or a guest (SGN-10). */
  whole: boolean
  /** They are a guest of it, with a role on the whole project: its pages and files, and not its Feedback, releases or automations. */
  guest: boolean
}

/** Whether the person reads the project's files and finds things of it by their names (`thingsNamed` keeps what is closed to a guest). */
export const isReadWhole = (p: Pick<ProjectRow, 'whole' | 'guest'>): boolean => p.whole || p.guest

export interface HitRow {
  id: string
  objectType: SpecsSearchObjectType
  objectId: string
  projectId: string
  documentId: string | null
  specId: string | null
  headingPath: string | null
  anchor: SpecsSearchAnchor
  snippet: string
  /** The snippet is the passage's whole text, without marks (LNG-2: `text-search/highlight.ts` marks it). */
  whole: boolean
  updatedAt: Date
  /** A place in the document that its address opens at, instead of a block. */
  place?: string
}

interface DocumentRow {
  id: string
  kind: NonNullable<SpecsSearchResult['documentKind']>
  name: string | null
  title: string
  specId: string | null
}

const enc = encodeURIComponent

/** The web app's address of a document (SPC-16's paths): a spec's, a product or steering one, a system design one, a skill, a feature. */
export function documentPath(org: string, key: string, doc: Pick<DocumentRow, 'id' | 'specId' | 'kind' | 'name'>, specSlug: string | undefined): string | null {
  const base = `/o/${enc(org)}/specs/${enc(key)}`
  // DSI-1: a spec has many contracts, each at its id
  if (doc.specId && doc.kind === 'contract') return specSlug ? `${base}/s/${enc(specSlug)}/contract/${doc.id}` : null
  if (doc.specId) return specSlug ? `${base}/s/${enc(specSlug)}/${enc(doc.kind)}` : null
  if (!doc.name) return null
  if (doc.kind === 'system_design') return `${base}/design/${enc(doc.name)}`
  // SSK-1: a project skill
  if (doc.kind === 'skill') return `${base}/skills/${enc(doc.name)}`
  // DOC-1: a feature document
  if (doc.kind === 'feature') return `${base}/features/${enc(doc.name)}`
  return `${base}/product/${enc(doc.name)}`
}

/** The longest address of a result (`SpecsSearchResult.url`). */
const URL_CHARS = 1000

/** A route opens in the contract's reading view, a component at its line of the source (DSI-1); a name that makes the address too long opens the contract. */
function contractPlace(anchor: HitRow['anchor'], path: string): string {
  const where = typeof anchor.route === 'string' ? `?view=read&route=${enc(anchor.route)}` : typeof anchor.component === 'string' ? `?component=${enc(anchor.component)}` : ''
  return path.length + where.length <= URL_CHARS ? where : ''
}

/** The key that was typed alone, in its usual form: `shop-5`, and `shop 5` where a project has the key SHOP. */
export function keyTyped(text: string, projectKeys: readonly string[]): string | null {
  if (ITEM_KEY.test(text)) return text.toUpperCase()
  const m = SPACED_KEY.exec(text)
  const prefix = m?.[1]!.toUpperCase()
  return m && (prefix === 'TC' || prefix === 'OP' || projectKeys.includes(prefix!)) ? `${prefix}-${m[2]}` : null
}

/** The page of results for `input`, as `viewer` may see them, in `tx` (a `withOrg` transaction). */
export async function searchSpecs(tx: OrgTx, viewer: SpecsSearchViewer, input: SpecsSearchInput, options: SpecsSearchOptions = {}): Promise<SpecsSearchAnswer> {
  const { answer, scope, text, filters, some } = await searchPassages(tx, viewer, input, options)
  const orSome = async (found: SpecsSearchAnswer): Promise<SpecsSearchAnswer> => {
    const partly = input.partly && some ? await some() : null
    return partly ? { ...found, ...partly } : found
  }
  const isFirst = (input.cursor?.page ?? 1) === 1 && (input.cursor?.offset ?? 0) === 0
  // a filter that keeps to documents, items or comments leaves nothing of the other places
  const isWide = input.type === undefined && input.placeId === undefined && Object.keys(filters).every((key) => key === 'projectKeys')
  if (!options.named || !viewer.userId || !isFirst || !text) return orSome(answer)
  let named: SpecsSearchNamed[] | undefined
  if (isWide) {
    const [org] = await tx.named('specs.search.org')<{ slug: string }>`select slug from organizations where id = ${tx.orgId}`
    named = await thingsNamed(tx, scope.filter(isReadWhole), text, {
      userId: viewer.userId,
      orgSlug: org?.slug ?? '',
      without: options.named.without,
      inProjects: input.projectId !== undefined || filters.projectKeys !== undefined,
    })
  }
  const found = { ...answer, ...(named ? { named } : {}) }
  const isFound = (a: SpecsSearchAnswer) => a.items.length > 0 || (a.named?.length ?? 0) > 0
  if (isFound(found) || options.named.isAgain) return found
  const instead = corrected(input.q, wordsOfTitles(await titlesOf(tx, scope.map((p) => p.id))))
  if (instead === null || [...instead].length > SPECS_SEARCH_LIMITS.queryChars) return orSome(found)
  // named only when it finds something: a second search that finds nothing helps nobody
  const other = await searchSpecs(tx, viewer, { ...input, q: instead, limit: 1 }, { ...options, named: { ...options.named, isAgain: true } })
  return isFound(other) ? { ...found, instead } : orSome(found)
}

interface Passages {
  answer: SpecsSearchAnswer
  /** The projects that were searched. */
  scope: ProjectRow[]
  /** The words, without the filters. */
  text: string
  filters: SpecsSearchFilters
  /** With nothing found: what holds the most of the words, or null. */
  some?: () => Promise<SpecsSearchAnswer | null>
}

/**
 * The projects the viewer can view, and those of them that are searched: the only ones. A project or a place asked for by id must be
 * one of them.
 */
export async function searchedProjects(
  tx: OrgTx,
  viewer: SpecsSearchViewer,
  input: Pick<SpecsSearchInput, 'projectId' | 'placeId'>,
  filters: SpecsSearchFilters,
): Promise<{ projects: ProjectRow[]; scope: ProjectRow[] }> {
  const projects = await tx.named('specs.search.projects')<ProjectRow>`
    select p.id, p.key, p.name, p.kind, p.updated_at as "updatedAt",
      ${wholeProjectCondition(tx, viewer.who)} and guest_open() as whole, not guest_open() as guest
    from spec_projects p
    left join spec_project_members pm on pm.project_id = p.id and pm.user_id = ${viewer.userId}::uuid
    where p.org_id = ${tx.orgId} and p.archived_at is null and ${viewableProjectCondition(tx, viewer.who)}`
  let scope = projects
  if (input.projectId !== undefined) {
    scope = projects.filter((p) => p.id === input.projectId)
    if (scope.length === 0) throw new SpecsSearchNotFound('no such project')
  }
  if (input.placeId !== undefined) {
    const projectId = await placeProject(tx, input.placeId)
    scope = scope.filter((p) => p.id === projectId)
    if (scope.length === 0) throw new SpecsSearchNotFound('no such place')
  }
  if (filters.projectKeys) scope = scope.filter((p) => filters.projectKeys!.includes(p.key))
  return { projects, scope }
}

async function searchPassages(tx: OrgTx, viewer: SpecsSearchViewer, input: SpecsSearchInput, options: SpecsSearchOptions): Promise<Passages> {
  const limit = Math.max(1, Math.min(SPECS_SEARCH_LIMITS.pageMax, Math.trunc(input.limit ?? SPECS_SEARCH_LIMITS.pageDefault)))
  const page = input.cursor?.page ?? 1
  const offset = input.cursor?.offset ?? 0
  const { text: words, filters } = parseSpecsSearchQuery(input.q)

  const { projects, scope } = await searchedProjects(tx, viewer, input, filters)
  const text = words.trim()
  const of = (answer: SpecsSearchAnswer): Passages => ({ answer, scope, text, filters })
  const types = searchTypes(input.type, filters).filter((t) => !input.without?.includes(t))
  if (!text) return of({ items: [], nextCursor: null, skipped: 'no_words' })
  if (scope.length === 0 || types.length === 0) return of({ items: [], nextCursor: null, skipped: 'no_scope' })
  const projectIds = scope.map((p) => p.id)

  // Words an index can find: not only stop words or punctuation, and not only excluded words.
  const key = keyTyped(text, scope.map((p) => p.key))
  // "Tax 2027" can be the item TAX-2027, and words: both are asked for, and the item goes first.
  const question = readQuestion(key && !ITEM_KEY.test(text) ? `${text} or ${key}` : text)
  const questions = await questionQueries(tx, question, { asWritten: true })
  const known = new Map(projects.map((p) => [p.id, p]))
  // SGN-4: a programme's name typed alone puts its own documents first
  const named = types.includes('document') && !filters.kinds && !filters.specSlugs ? programmesNamed(scope, text) : []
  const ofProgrammes = named.length > 0 ? await programmeDocuments(tx, named, Math.min(PROGRAMME_LEAD, limit - 1)) : []
  // A spec, a feature or another document of the project whose name holds what was typed goes first too: its text need not say the name, and can still be empty.
  const ofName = types.includes('document') && !filters.specSlugs ? await documentsNamed(tx, projectIds, text, filters.kinds ? documentKindsOf(filters.kinds) : null) : []
  // what the first page begins with; a further page leaves it out of its own
  const begins = [...ofProgrammes, ...ofName].slice(0, Math.max(1, limit - 1))
  const led = new Set(begins.map((h) => h.id))
  const lead = page === 1 && offset === 0 ? begins : []
  if (!questions) {
    const items = await resultsOf(tx, lead, known, question.marks)
    return of(items.length > 0 ? { items, nextCursor: null } : { items: [], nextCursor: null, skipped: 'no_words' })
  }

  let specIds: string[] | null = null
  if (filters.specSlugs) {
    const rows = await tx.named('specs.search.spec_filter')<{ id: string }>`
      select id from specs where org_id = ${tx.orgId} and project_id = any(${uuids(projectIds)}::uuid[]) and slug = any(${texts(filters.specSlugs)}::text[]) and deleted_at is null`
    if (rows.length === 0) return of({ items: [], nextCursor: null, skipped: 'no_scope' })
    specIds = rows.map((r) => r.id)
  }
  // An item key or a spec slug typed alone goes first.
  let slugSpecs: string[] | null = null
  if (SPEC_SLUG.test(text.toLowerCase())) {
    const rows = await tx.named('specs.search.slug_boost')<{ id: string }>`
      select id from specs where org_id = ${tx.orgId} and project_id = any(${uuids(projectIds)}::uuid[]) and slug = ${text.toLowerCase()} and deleted_at is null`
    if (rows.length > 0) slugSpecs = rows.map((r) => r.id)
  }

  const allTypes = types.length === SPECS_SEARCH_OBJECT_TYPES.length
  const resolved = filters.threadStates && filters.threadStates.length === 1 ? filters.threadStates[0] === 'resolved' : null
  const assignee = filters.assigneeMe ? viewer.userId : null
  if (filters.assigneeMe && !assignee) return of({ items: [], nextCursor: null, skipped: 'no_scope' })
  const sleep = options.sleepSeconds && options.sleepSeconds > 0 ? tx.fragment`cross join lateral (select pg_sleep(${options.sleepSeconds})) z` : tx.fragment``

  const languages = options.languages ?? true
  await tx.named('specs.search.timeout')`select set_config('statement_timeout', ${String(SPECS_SEARCH_LIMITS.timeoutMs)}, true)`
  const ask = (asked: QuestionQueries) => tx.named('specs.search.query')<HitRow>`
    select s.id::text as id, s.object_type as "objectType", s.object_id as "objectId", s.project_id as "projectId",
      s.document_id as "documentId", s.spec_id as "specId", s.heading_path as "headingPath", s.anchor, s.snippet, s.whole,
      s.updated_at as "updatedAt"
    from spec_search_languages(
      ${asked.english}::tsquery,
      ${languages ? asked.configs : null}::text[],
      ${languages ? asked.queries : null}::text[]::tsquery[],
      ${question.marks.runs.length > 0},
      ${uuids(projectIds)}::uuid[],
      ${allTypes ? null : texts(types)}::text[],
      ${specIds ? uuids(specIds) : null}::uuid[],
      ${filters.kinds ? texts(documentKindsOf(filters.kinds)) : null}::text[],
      ${filters.statuses ? texts(filters.statuses) : null}::text[],
      ${assignee}::uuid,
      ${resolved}::boolean,
      ${key}::text,
      ${slugSpecs ? uuids(slugSpecs) : null}::uuid[],
      ${limit - lead.length + 1}::integer,
      ${offset}::integer
    ) s ${sleep}`
  const criterion = page === 1 && offset === 0 && types.includes('document') ? criterionTyped(text) : null
  if (criterion) {
    const of = await questionQueries(tx, readQuestion(`"${criterion.requirementId}"`), { asWritten: true })
    if (of) lead.unshift(...(await criterionPlaces(tx, await ask(of), criterion.id)).slice(0, Math.max(1, limit - 1) - lead.length))
  }
  const pageOf = async (rows: HitRow[], words?: number): Promise<SpecsSearchAnswer> => {
    await readUnmarked(tx, rows, question.marks)
    const room = limit - lead.length
    const more = rows.length > room && page < SPECS_SEARCH_LIMITS.pages
    // The leading passages come once, on the first page.
    const found = await resultsOf(tx, [...lead, ...rows.slice(0, room).filter((h) => !led.has(h.id))], known, question.marks)
    return {
      items: input.placeId === undefined ? found : await withPlace(tx, found, input.placeId),
      nextCursor: more ? encodeSpecsSearchCursor({ page: page + 1, offset: offset + room, ...(words === undefined ? {} : { words }) }) : null,
      ...(words === undefined ? {} : { partly: true }),
    }
  }
  const askSome = async (of: SomeWords, count: number): Promise<HitRow[]> => {
    const asked = await questionQueries(tx, readQuestion(someWordsQuestion(of.words, count, of.kept)), { asWritten: true })
    const found = asked ? await ask(asked) : []
    // The skills that every project is given say much about contracts, customers and days: none of it is what somebody looks for with
    // some words of a sentence. They are the last of the rows.
    return filters.kinds?.includes('skill') ? found : withoutGiven(tx, found)
  }
  if (input.cursor?.words !== undefined) {
    // a further page of what holds so many of the words
    const less = await someWords(tx, text)
    const count = Math.min(input.cursor.words, less?.words.length ?? 0)
    return of(await pageOf(less ? await askSome(less, count) : [], count))
  }

  let rows = await ask(questions)
  // Nothing has all of these words: the last one may still be half typed ("total is wro"). A further page of such a search comes
  // here too: one of whole words is asked for only when it has a row.
  const begun = rows.length === 0 ? await begunQueries(tx, text) : null
  if (begun) rows = await ask(begun)
  const answer = await pageOf(rows)
  // a key that is no item's is not two words
  if (answer.items.length > 0 || page > 1 || offset > 0 || key) return of(answer)

  /** The passages that hold the most of the words, one word less each time; null when that takes too long: that nothing holds all of them is known. */
  const some = async (): Promise<SpecsSearchAnswer | null> => {
    const less = await someWords(tx, text)
    if (!less) return null
    const until = performance.now() + SOME_WORDS_MS
    await tx.named('specs.search.some_begin')`savepoint some_words`
    try {
      for (let count = less.most; count >= less.least; count--) {
        const left = Math.floor(until - performance.now())
        if (left < 1) break
        await tx.named('specs.search.timeout')`select set_config('statement_timeout', ${String(left)}, true)`
        const some = await askSome(less, count)
        if (some.length === 0) continue
        await tx.named('specs.search.timeout')`select set_config('statement_timeout', ${String(SPECS_SEARCH_LIMITS.timeoutMs)}, true)`
        return await pageOf(some, count)
      }
    } catch (err) {
      if (!isDbUnavailable(err) || err.reason !== 'statement_timeout') throw err
    }
    await tx.named('specs.search.some_undo')`rollback to savepoint some_words`
    return null
  }
  return { ...of(answer), some }
}

/** The passages without those of the skills that every project is given from the catalogue. */
export async function withoutGiven(tx: OrgTx, hits: HitRow[]): Promise<HitRow[]> {
  const ids = [...new Set(hits.flatMap((h) => (h.objectType === 'document' && h.documentId ? [h.documentId] : [])))]
  if (ids.length === 0) return hits
  const given = await tx.named('specs.search.given')<{ id: string }>`
    select id from spec_documents where org_id = ${tx.orgId} and id = any(${uuids(ids)}::uuid[]) and skill_source is not null`
  const out = new Set(given.map((d) => d.id))
  return hits.filter((h) => !(h.objectType === 'document' && out.has(h.documentId!)))
}

/** The time for what holds only some of the words, beside the time of the search itself. */
export const SOME_WORDS_MS = 1_500

/**
 * `ts_headline` marks the words with the letters that were asked for. A passage found by the same word with other accents
 * ("Café" for "cafe", text-search/accents.ts) has no mark then: it is read whole, and marked as `markedSnippet` does.
 */
export async function readUnmarked(tx: OrgTx, hits: HitRow[], marks: Question['marks']): Promise<void> {
  const unmarked = hits.filter((h) => !h.whole && !(h.snippet ?? '').includes(MARK_START))
  if (unmarked.length === 0) return
  const read = await tx.named('specs.search.unmarked')<{ id: string; text: string }>`
    select id::text as id, text from spec_search_chunks where org_id = ${tx.orgId} and id = any(${texts(unmarked.map((h) => h.id))}::bigint[])`
  const textOf = new Map(read.map((r) => [r.id, r.text]))
  for (const h of unmarked) {
    const text = textOf.get(h.id)
    if (text === undefined || findMarks(text, marks).length === 0) continue
    h.snippet = text
    h.whole = true
  }
}

/** How many documents of a programme a search for its name puts first. */
export const PROGRAMME_LEAD = 5

/** The programmes among `scope` whose whole name is what was typed. */
export function programmesNamed(scope: readonly ProjectRow[], text: string): string[] {
  const typed = plainName(text)
  return scope.filter((p) => p.kind === 'programme' && plainName(p.name) === typed).map((p) => p.id)
}

/** The first passage of the documents of these programmes that changed last; its skills are for the agent, and are none of what it shares. */
export async function programmeDocuments(tx: OrgTx, projectIds: readonly string[], max: number): Promise<HitRow[]> {
  if (max < 1) return []
  return tx.named('specs.search.programme_documents')<HitRow>`
    select c.id::text as id, c.object_type as "objectType", c.object_id as "objectId", c.project_id as "projectId", c.document_id as "documentId", c.spec_id as "specId",
      c.heading_path as "headingPath", c.anchor, left(c.text, ${SPECS_SEARCH_LIMITS.snippetChars * 2}) as snippet, false as whole, c.updated_at as "updatedAt"
    from spec_search_chunks c join spec_documents d on d.org_id = c.org_id and d.id = c.document_id and d.kind <> 'skill'
    where c.org_id = ${tx.orgId} and c.project_id = any(${uuids(projectIds)}::uuid[]) and c.object_type = 'document' and c.chunk_index = 0
    order by c.updated_at desc, c.id desc limit ${max}`
}

/** The number of a criterion, typed alone: as it is written, or without its `AC-`. */
export function criterionTyped(text: string): { id: string; requirementId: string } | null {
  const id = text.toUpperCase().replace(/^(?!AC-)/, 'AC-')
  const read = parseStableCriterionId(id)
  return read && { id, requirementId: read.requirementId }
}

/** Of how many documents a search for the number of a criterion reads the text. */
const CRITERION_DOCUMENTS = 5

/**
 * DPH-1: the criterion `id` in the documents of `hits`, the passages that name its requirement. Its number is counted and stands in no text, so
 * the words of a passage never hold it.
 */
export async function criterionPlaces(tx: OrgTx, hits: readonly HitRow[], id: string): Promise<HitRow[]> {
  const of = new Map<string, HitRow>()
  for (const h of hits) if (h.objectType === 'document' && h.documentId && !of.has(h.documentId)) of.set(h.documentId, h)
  if (of.size === 0) return []
  const documents = await tx.named('specs.search.criterion_documents')<{ id: string; kind: string; markdown: string }>`
    select id, kind, markdown from spec_documents
    where org_id = ${tx.orgId} and id = any(${uuids([...of.keys()])}::uuid[]) and kind in ('requirements', 'feature') and deleted_at is null
    order by array_position(${uuids([...of.keys()])}::uuid[], id) limit ${CRITERION_DOCUMENTS}`
  return documents.flatMap((d) => {
    const anchors = sourceAnchorsOf(d.markdown, d.kind)
    const place = anchors.find((a) => a.kind === 'criterion' && a.id === id)
    if (!place) return []
    const title = anchors.findLast((a) => a.kind === 'requirement' && a.line < place.line)
    return [{ ...of.get(d.id)!, id: `criterion ${d.id}`, headingPath: title ? `${title.id}: ${title.text}` : null, anchor: {}, snippet: `${id} ${place.text}`, whole: true, place: place.id }]
  })
}

/** How many names a search for them puts first, and how many the database offers to choose from. */
const NAME_LEAD = 3
const NAMES_READ = 50
/**
 * The first document of the specs, the project's own documents (a feature, a system design, a steering or product
 * document) and the API contracts of specs, whose name holds what was typed: the shortest names first, so a whole name
 * before a longer one. A note of Knowledge is found by its name as a file is (`named.ts`): it is on no page of documents. Every project has the built-in skills, whose names hold many usual words: they come first only
 * when `kinds` asks for skills. With `kinds`, only documents of these kinds with a name of their own: a spec's name is
 * not that of its design.
 */
export async function documentsNamed(tx: OrgTx, projectIds: readonly string[], text: string, kinds: readonly SpecsSearchDocumentKind[] | null): Promise<HitRow[]> {
  const typed = plainName(text)
  if (!canBeName(typed)) return []
  const named = await tx.named('specs.search.names')<{ id: string; ofSpec: boolean; title: string; slug: string }>`
    select id, "ofSpec", title, slug from (
      select id, true as "ofSpec", title, slug, updated_at from specs
      where org_id = ${tx.orgId} and project_id = any(${uuids(projectIds)}::uuid[]) and deleted_at is null and ${kinds === null}
      union all
      select d.id, false, d.title, d.name, d.updated_at from spec_documents d left join specs s on s.org_id = d.org_id and s.id = d.spec_id
      where d.org_id = ${tx.orgId} and d.project_id = any(${uuids(projectIds)}::uuid[]) and d.deleted_at is null
        and (d.spec_id is null or (d.kind = 'contract' and s.deleted_at is null))
        and case when ${kinds === null} then d.kind not in ('skill', 'knowledge') else d.kind = any(${texts(kinds ?? [])}::text[]) end
    ) n
    where ${mayHold(tx, tx.fragment`title`, typed)} or slug = ${typed}
    order by length(title), updated_at desc, id limit ${NAMES_READ}`
  const lead = named.filter((n) => n.slug === typed || namesSpec(n.title, typed)).slice(0, NAME_LEAD)
  if (lead.length === 0) return []
  const idsOf = (ofSpec: boolean) => uuids(lead.filter((n) => n.ofSpec === ofSpec).map((n) => n.id))
  // a contract stands for itself, also when its spec is named too
  const rows = await tx.named('specs.search.named_documents')<HitRow & { namedId: string }>`
    select distinct on ("namedId") case when d.id = any(${idsOf(false)}::uuid[]) then d.id else d.spec_id end as "namedId", coalesce(c.id::text, d.id::text) as id, 'document' as "objectType", d.id as "objectId", d.project_id as "projectId",
      d.id as "documentId", d.spec_id as "specId", c.heading_path as "headingPath", coalesce(c.anchor, '{}'::jsonb) as anchor,
      left(coalesce(c.text, ''), ${SPECS_SEARCH_LIMITS.snippetChars * 2}) as snippet, true as whole, d.updated_at as "updatedAt"
    from spec_documents d
    left join spec_search_chunks c on c.org_id = d.org_id and c.document_id = d.id and c.object_type = 'document' and c.chunk_index = 0
    where d.org_id = ${tx.orgId} and (d.spec_id = any(${idsOf(true)}::uuid[]) or d.id = any(${idsOf(false)}::uuid[])) and d.deleted_at is null
    order by "namedId", array_position(array['requirements', 'bugfix', 'design', 'tasks'], d.kind)`
  return lead.flatMap((n) => rows.filter((r) => r.namedId === n.id))
}

/** Each result of a feature document with the feature's state in the place. */
export async function withPlace(tx: OrgTx, items: SpecsSearchResult[], placeId: string): Promise<SpecsSearchResult[]> {
  const ofFeature = (r: SpecsSearchResult) => r.documentKind === 'feature' && r.documentId !== undefined && r.specSlug === undefined
  const cells = await statesInPlace(tx, placeId, [...new Set(items.filter(ofFeature).map((r) => r.documentId!))])
  return items.map((r) => (ofFeature(r) ? { ...r, place: cells.get(r.documentId!) ?? NOT_YET } : r))
}

/** The page's rows with what a result shows: titles, slugs, kinds and the web address (a row whose source went is left out). */
export const resultsOf = async (tx: OrgTx, hits: HitRow[], projects: ReadonlyMap<string, ProjectRow>, marks: Question['marks']): Promise<SpecsSearchResult[]> =>
  [...(await resultsByRow(tx, hits, projects, marks)).values()]

/** The same by the id of its row, in the order of the rows. */
export async function resultsByRow(tx: OrgTx, hits: readonly HitRow[], projects: ReadonlyMap<string, ProjectRow>, marks: Question['marks']): Promise<Map<string, SpecsSearchResult>> {
  if (hits.length === 0) return new Map()
  const docIds = [...new Set(hits.flatMap((h) => (h.documentId ? [h.documentId] : [])))]
  const itemIds = [...new Set(hits.filter((h) => h.objectType === 'work_item').map((h) => h.objectId))]
  const caseIds = [...new Set(hits.filter((h) => h.objectType === 'test_case').map((h) => h.objectId))]
  const pointIds = [...new Set(hits.filter((h) => h.objectType === 'open_point').map((h) => h.objectId))]
  const [org] = await tx.named('specs.search.org')<{ slug: string }>`select slug from organizations where id = ${tx.orgId}`
  const docs = docIds.length
    ? await tx.named('specs.search.documents')<DocumentRow>`
        select id, kind, name, title, spec_id as "specId" from spec_documents
        where org_id = ${tx.orgId} and id = any(${uuids(docIds)}::uuid[]) and deleted_at is null`
    : []
  const specIds = [...new Set(docs.flatMap((d) => (d.specId ? [d.specId] : [])))]
  const specs = specIds.length
    ? await tx.named('specs.search.specs')<{ id: string; slug: string; title: string }>`
        select id, slug, title from specs where org_id = ${tx.orgId} and id = any(${uuids(specIds)}::uuid[]) and deleted_at is null`
    : []
  const items = itemIds.length
    ? await tx.named('specs.search.items')<{ id: string; title: string }>`
        select id, title from work_items where org_id = ${tx.orgId} and id = any(${uuids(itemIds)}::uuid[])`
    : []
  const cases = caseIds.length
    ? await tx.named('specs.search.test_cases')<{ id: string; number: number; title: string }>`
        select id, number, title from test_cases where org_id = ${tx.orgId} and id = any(${uuids(caseIds)}::uuid[]) and deleted_at is null`
    : []
  const points = pointIds.length
    ? await tx.named('specs.search.open_points')<{ id: string; number: number; title: string }>`
        select id, number, title from open_points where org_id = ${tx.orgId} and id = any(${uuids(pointIds)}::uuid[])`
    : []
  const pointById = new Map(points.map((p) => [p.id, p]))
  const caseById = new Map(cases.map((c) => [c.id, c]))
  const docById = new Map(docs.map((d) => [d.id, d]))
  const specById = new Map(specs.map((s) => [s.id, s]))
  const itemById = new Map(items.map((i) => [i.id, i]))
  const orgSlug = org?.slug ?? ''
  const out = new Map<string, SpecsSearchResult>()
  for (const h of hits) {
    const project = projects.get(h.projectId)
    if (!project) continue
    const projectKey = project.key
    const headline = h.snippet ?? ''
    const snippet = snippetMarks(h.whole ? markedSnippet(headline, marks, MARK_START, MARK_END) : headline, SPECS_SEARCH_LIMITS.snippetChars)
    const base = { objectType: h.objectType, objectId: h.objectId, projectId: h.projectId, projectKey, ...(project.kind === 'programme' ? { programme: project.name } : {}), snippet, updatedAt: new Date(h.updatedAt).toISOString() }
    if (h.objectType === 'work_item') {
      const item = itemById.get(h.objectId)
      const itemKey = h.anchor.key
      if (!item || !itemKey) continue
      out.set(h.id, { ...base, title: item.title, anchor: { key: itemKey }, url: `/o/${enc(orgSlug)}/specs/${enc(projectKey)}/items/${enc(itemKey)}` })
      continue
    }
    if (h.objectType === 'test_case') {
      const found = caseById.get(h.objectId)
      if (!found) continue
      out.set(h.id, { ...base, title: found.title, anchor: { key: `TC-${found.number}` }, url: `/o/${enc(orgSlug)}/specs/${enc(projectKey)}/tests/cases/${found.number}` })
      continue
    }
    if (h.objectType === 'open_point') {
      const point = pointById.get(h.objectId)
      if (!point) continue
      const key = openPointKey(point.number)
      out.set(h.id, { ...base, title: point.title, anchor: { key }, url: `/o/${enc(orgSlug)}/specs/${enc(projectKey)}/open-points/${key}` })
      continue
    }
    const doc = h.documentId ? docById.get(h.documentId) : undefined
    if (!doc) continue
    const spec = doc.specId ? specById.get(doc.specId) : undefined
    const specSlug = spec?.slug
    const path = documentPath(orgSlug, projectKey, doc, specSlug)
    if (!path) continue
    const where = h.objectType === 'comment' ? (h.anchor.threadId ? `?thread=${enc(h.anchor.threadId)}` : '') : h.place !== undefined ? `?place=${enc(h.place)}` : typeof h.anchor.block === 'number' ? `?block=${h.anchor.block}` : contractPlace(h.anchor, path)
    const anchor: SpecsSearchAnchor =
      h.objectType === 'comment'
        ? { ...(h.anchor.threadId ? { threadId: h.anchor.threadId } : {}), resolved: h.anchor.resolved === true }
        : {
            ...(typeof h.anchor.block === 'number' ? { block: h.anchor.block } : {}),
            ...(typeof h.anchor.part === 'number' ? { part: h.anchor.part } : {}),
            ...(typeof h.anchor.taskId === 'string' ? { taskId: h.anchor.taskId.slice(0, 32) } : {}),
            ...(typeof h.anchor.route === 'string' ? { route: h.anchor.route } : {}),
            ...(typeof h.anchor.component === 'string' ? { component: h.anchor.component } : {}),
          }
    out.set(h.id, {
      ...base,
      documentId: doc.id,
      documentKind: doc.kind,
      ...(doc.name ? { documentName: doc.name } : {}),
      ...(spec ? { specSlug: spec.slug, specTitle: spec.title } : {}),
      title: doc.title,
      ...(h.objectType === 'document' && h.headingPath ? { headingPath: h.headingPath } : {}),
      anchor,
      url: `${path}${where}`,
    })
  }
  return out
}
