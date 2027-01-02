/**
 * Search in Specs (SPC-14 step 5): one search over a project's or an organisation's spec documents, product, steering
 * and system design documents, comments and work items, answering only what the caller may read.
 *
 * GET /api/v1/orgs/:orgId/specs-search?q=&projectId=&type=&cursor=&limit=   specs.search.query   every member (the projects they can view)
 *
 * - `q`: 1 to 200 characters after trimming (counted in code points, so 200 emoji are allowed). Words, `"quoted
 *   phrases"`, `or` and `-excluded` words, as PostgreSQL's `websearch_to_tsquery` reads them, and the filters of
 *   `parseSpecsSearchQuery` below. Every character is text: nothing in it is ever a syntax error.
 * - `projectId`: one project (404 when the caller cannot view it); without it, every project they can view.
 * - `type`: documents, comments or work items only (as `in:` in the query).
 * - `place`: the id of one of a project's places (RPL-7): only that project is searched, and each result of a feature document says
 *   which state the feature has there (`place`). 404 when the caller cannot view the project.
 * - `limit`: 1 to 50 results (20 by default); `cursor`: the `nextCursor` of the previous page. There are at most 10
 *   pages; the cursor of an eleventh page, or one that does not decode, is refused.
 *
 * - `partly=true`: a search of several words of which no text holds all is answered with what holds the most of them, and `partly: true`.
 *   Without it such a search finds nothing. A phrase and an excluded word always hold, and `or` says itself what is enough.
 *
 * Each of these is 400 `validation_failed` naming the field, before any search runs. A session or a token holding
 * `specs:read` (PLT-14, HND-06) may call it; any other token gets 403. 30 searches a minute per person, 120 per API
 * token. A search that takes longer than 3 s answers 503 `unavailable` with `Retry-After` and `details.reason`
 * `search_timeout`.
 *
 * A result's `snippet` is plain text with `marks`, the `[start, end)` ranges of the matched words in UTF-16 code units
 * (JavaScript string indexes): a client draws `<mark>` from them, never HTML. `url` is the web app's address of the
 * result: the document at its section (`?block=`), the document with the comment thread open (`?thread=`), or the item.
 *
 * Beside the results, the first page of a signed-in person's search says in `named` which other things have what was typed
 * as their name or their key: feedback (`FB-12`), themes, releases, phases, change requests, runs and bugs of tests, files of
 * Knowledge, drawings, sets of questions, automations, requests, urgent fixes, differences and projects.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'
import { CODE_TODAY_LIMITS, CodeToday } from './specs-code-today.ts'
import { PLACE_STATES } from './specs-places.ts'
import { SPEC_DOCUMENT_NAME_CHARS, SPEC_PROJECT_KEY_PATTERN, SpecDocumentKindSchema } from './specs.ts'
import { WORK_ITEM_STATUSES } from './specs-work-items.ts'

export const SPECS_SEARCH_OBJECT_TYPES = ['document', 'comment', 'work_item', 'test_case', 'open_point'] as const
export type SpecsSearchObjectType = (typeof SPECS_SEARCH_OBJECT_TYPES)[number]
export const SpecsSearchObjectTypeSchema = z.enum(SPECS_SEARCH_OBJECT_TYPES)

/**
 * What the search finds by its name or its key alone, in the order they are shown where nothing else decides: places with
 * lists and pages of their own, whose texts this search does not read.
 */
export const SPECS_SEARCH_NAMED_KINDS = [
  'project',
  'release',
  'phase',
  'theme',
  'feedback',
  'change_request',
  'test_run',
  'test_bug',
  'knowledge',
  'drawing',
  'question_set',
  'automation',
  'project_request',
  'urgent_fix',
  'difference',
] as const
export type SpecsSearchNamedKind = (typeof SPECS_SEARCH_NAMED_KINDS)[number]

/** The kinds Specs search finds: a knowledge note (KB-3) is found by the knowledge search, not this one. */
export const SPECS_SEARCH_DOCUMENT_KINDS = SpecDocumentKindSchema.exclude(['knowledge']).options
export type SpecsSearchDocumentKind = (typeof SPECS_SEARCH_DOCUMENT_KINDS)[number]

export const SPECS_SEARCH_LIMITS = {
  /** Characters (code points) of `q` after trimming. */
  queryChars: 200,
  pageDefault: 20,
  pageMax: 50,
  /** Pages of one query: the cursor of the eleventh is refused. */
  pages: 10,
  /** Characters of a snippet, at most. */
  snippetChars: 1200,
  /** Things found by their name (`named`), at most. */
  named: 20,
  /** Rules of one hit that the code does not follow today, and the characters of the name of each (a heading). */
  codeToday: 3,
  codeTodayPlaceChars: 400,
  /** Searches a minute: per person, and per API token. */
  perPersonPerMinute: 30,
  perTokenPerMinute: 120,
  /** The search statement's `statement_timeout`. */
  timeoutMs: 3000,
} as const

/** Code points, not UTF-16 code units: an emoji is one character. */
const codePoints = (s: string) => [...s].length

// ---- the filters a person writes in the box ----

/** The filter keys of the box, in the order the docs list them. */
export const SPECS_SEARCH_FILTER_KEYS = ['in', 'project', 'spec', 'kind', 'status', 'assignee', 'is'] as const
export type SpecsSearchFilterKey = (typeof SPECS_SEARCH_FILTER_KEYS)[number]

/** What `in:` takes, and the object type each names. */
const IN_VALUES: Record<string, SpecsSearchObjectType> = {
  documents: 'document',
  document: 'document',
  docs: 'document',
  comments: 'comment',
  comment: 'comment',
  items: 'work_item',
  item: 'work_item',
  tests: 'test_case',
  test: 'test_case',
  points: 'open_point',
  point: 'open_point',
}

const SPEC_SLUG = /^[a-z0-9][a-z0-9-]{0,63}$/

/** The filters of a query: within one key the values are alternatives (or); different keys all apply (and). */
export interface SpecsSearchFilters {
  types?: SpecsSearchObjectType[]
  projectKeys?: string[]
  specSlugs?: string[]
  kinds?: SpecsSearchDocumentKind[]
  statuses?: (typeof WORK_ITEM_STATUSES)[number][]
  /** `assignee:me`: work items assigned to the caller. */
  assigneeMe?: true
  /** `is:open`, `is:resolved`: comment threads in that state. */
  threadStates?: ('open' | 'resolved')[]
}

export interface ParsedSpecsSearch {
  /** The words left once the filters are taken out, for `websearch_to_tsquery`. */
  text: string
  filters: SpecsSearchFilters
}

function addValue<K extends keyof SpecsSearchFilters>(filters: SpecsSearchFilters, key: K, value: NonNullable<SpecsSearchFilters[K]> extends Array<infer V> ? V : never): void {
  const list = (filters[key] ?? []) as unknown[]
  if (!list.includes(value)) list.push(value)
  ;(filters as Record<string, unknown>)[key] = list
}

/** One `key:value` as a filter, or false when it is not one (it then stays text). */
function takeFilter(filters: SpecsSearchFilters, token: string): boolean {
  const m = /^([a-z]+):(.+)$/i.exec(token)
  if (!m) return false
  const key = m[1]!.toLowerCase()
  const raw = m[2]!
  const value = raw.toLowerCase()
  switch (key) {
    case 'in': {
      const type = IN_VALUES[value]
      if (!type) return false
      addValue(filters, 'types', type)
      return true
    }
    case 'project': {
      const k = raw.toUpperCase()
      if (!SPEC_PROJECT_KEY_PATTERN.test(k)) return false
      addValue(filters, 'projectKeys', k)
      return true
    }
    case 'spec':
      if (!SPEC_SLUG.test(value)) return false
      addValue(filters, 'specSlugs', value)
      return true
    case 'kind': {
      const kind = value.replace(/-/g, '_')
      if (!(SPECS_SEARCH_DOCUMENT_KINDS as readonly string[]).includes(kind)) return false
      addValue(filters, 'kinds', kind as SpecsSearchDocumentKind)
      return true
    }
    case 'status': {
      const status = value.replace(/-/g, '_')
      if (!(WORK_ITEM_STATUSES as readonly string[]).includes(status)) return false
      addValue(filters, 'statuses', status as (typeof WORK_ITEM_STATUSES)[number])
      return true
    }
    case 'assignee':
      if (value !== 'me') return false
      filters.assigneeMe = true
      return true
    case 'is':
      if (value !== 'open' && value !== 'resolved') return false
      addValue(filters, 'threadStates', value)
      return true
    default:
      return false
  }
}

/**
 * The filters and the words of a query typed in the search box. A filter is a whole word `key:value` outside quotes
 * with a known key and value (`in:documents|comments|items`, `project:<KEY>`, `spec:<slug>`, `kind:<document kind>`,
 * `status:<item status>`, `assignee:me`, `is:open|resolved`); anything else, an unknown value included, stays text.
 */
export function parseSpecsSearchQuery(q: string): ParsedSpecsSearch {
  const filters: SpecsSearchFilters = {}
  const words: string[] = []
  // Words split at white space outside double quotes; a quote left open runs to the end, as websearch_to_tsquery reads it.
  let current = ''
  let quoted = false
  const flush = () => {
    if (current === '') return
    if (current.includes('"') || !takeFilter(filters, current)) words.push(current)
    current = ''
  }
  for (const ch of q) {
    if (ch === '"') quoted = !quoted
    if (!quoted && /\s/u.test(ch)) flush()
    else current += ch
  }
  flush()
  return { text: words.join(' '), filters }
}

/** The filter keys a query uses (for the timeout log line, never their values). */
export function specsSearchFilterKeys(filters: SpecsSearchFilters): SpecsSearchFilterKey[] {
  const keys: SpecsSearchFilterKey[] = []
  if (filters.types) keys.push('in')
  if (filters.projectKeys) keys.push('project')
  if (filters.specSlugs) keys.push('spec')
  if (filters.kinds) keys.push('kind')
  if (filters.statuses) keys.push('status')
  if (filters.assigneeMe) keys.push('assignee')
  if (filters.threadStates) keys.push('is')
  return keys
}

// ---- the cursor ----

/** Where the next page starts: its number (2 to 10) and the results before it. */
export interface SpecsSearchCursor {
  page: number
  offset: number
  /** The pages of what holds only some of the words: so many of them. */
  words?: number
}

const base64url = {
  encode: (s: string) => btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''),
  decode: (s: string) => atob(s.replace(/-/g, '+').replace(/_/g, '/')),
}

export function encodeSpecsSearchCursor(c: SpecsSearchCursor): string {
  return base64url.encode(JSON.stringify({ v: 1, p: c.page, o: c.offset, ...(c.words === undefined ? {} : { w: c.words }) }))
}

/** The cursor, or null when it does not decode or names a page outside 2 to 10. */
export function decodeSpecsSearchCursor(raw: string): SpecsSearchCursor | null {
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(raw)) return null
  let parsed: unknown
  try {
    parsed = JSON.parse(base64url.decode(raw))
  } catch {
    return null
  }
  if (!parsed || typeof parsed !== 'object') return null
  const { v, p, o, w } = parsed as { v?: unknown; p?: unknown; o?: unknown; w?: unknown }
  if (v !== 1 || !Number.isInteger(p) || !Number.isInteger(o)) return null
  if (w !== undefined && !(Number.isInteger(w) && (w as number) >= 0 && (w as number) <= SPECS_SEARCH_LIMITS.queryChars)) return null
  const page = p as number
  const offset = o as number
  if (page < 2 || page > SPECS_SEARCH_LIMITS.pages) return null
  // each page before held 1 to 50 results, and the first one maybe only what the words are the name of, which is not counted (#2538)
  if (offset < page - 2 || offset > (page - 1) * SPECS_SEARCH_LIMITS.pageMax) return null
  return { page, offset, ...(w === undefined ? {} : { words: w as number }) }
}

// ---- the route ----

export const SpecsSearchQuery = z.strictObject({
  q: z
    .string()
    .max(4 * SPECS_SEARCH_LIMITS.queryChars)
    .trim()
    .min(1)
    .refine((s) => codePoints(s) <= SPECS_SEARCH_LIMITS.queryChars, { message: `must be at most ${SPECS_SEARCH_LIMITS.queryChars} characters` }),
  projectId: Id.optional(),
  type: SpecsSearchObjectTypeSchema.optional(),
  place: Id.optional(),
  cursor: z
    .string()
    .max(64)
    .refine((s) => decodeSpecsSearchCursor(s) !== null, { message: 'is not a cursor of this search, or is past the tenth page' })
    .optional(),
  limit: z.coerce.number().int().min(1).max(SPECS_SEARCH_LIMITS.pageMax).default(SPECS_SEARCH_LIMITS.pageDefault),
  /** `true`: when nothing holds all of the words, the answer has what holds the most of them, and says so (`partly`). */
  partly: z.enum(['true', 'false']).optional(),
})
export type SpecsSearchQuery = z.input<typeof SpecsSearchQuery>

/** Where a result opens: a document's block (and part of a long block, and a task list's first task), a comment thread, a work item. */
export const SpecsSearchAnchor = z.strictObject({
  block: z.number().int().min(0).optional(),
  part: z.number().int().min(0).optional(),
  taskId: z.string().max(32).optional(),
  threadId: Id.optional(),
  resolved: z.boolean().optional(),
  key: z.string().max(20).optional(),
  /** Of an API contract: the route or channel, or the component (`schemas/Order`). */
  route: z.string().max(300).optional(),
  component: z.string().max(300).optional(),
})
export type SpecsSearchAnchor = z.infer<typeof SpecsSearchAnchor>

export const SpecsSearchSnippet = z.strictObject({
  text: z.string().max(4 * SPECS_SEARCH_LIMITS.snippetChars),
  /** `[start, end)` of each matched word in `text`, in order, in UTF-16 code units. */
  marks: z.array(z.tuple([z.number().int().min(0), z.number().int().min(0)])).max(200),
})
export type SpecsSearchSnippet = z.infer<typeof SpecsSearchSnippet>

export const SpecsSearchResult = z.strictObject({
  objectType: SpecsSearchObjectTypeSchema,
  /** The document, the comment, or the work item. */
  objectId: Id,
  projectId: Id,
  projectKey: z.string().max(6),
  /** The name of the programme it belongs to (SGN-4); absent for what is a project's. */
  programme: z.string().max(120).optional(),
  /** Documents and comments: the document (and its spec, unless it is a product, steering or system design document). */
  documentId: Id.optional(),
  documentKind: SpecDocumentKindSchema.optional(),
  /** A product, steering or system design document's name (its address). */
  documentName: z.string().max(SPEC_DOCUMENT_NAME_CHARS).optional(),
  specSlug: z.string().max(64).optional(),
  /** What people call the spec that the document belongs to: most specs have a document "Requirements". */
  specTitle: z.string().max(200).optional(),
  /** The document's title (a comment's document), or the work item's title. */
  title: z.string().max(300),
  /** Documents: the headings above the chunk, such as "Requirement 2 > Acceptance Criteria". */
  headingPath: z.string().max(1000).optional(),
  snippet: SpecsSearchSnippet,
  anchor: SpecsSearchAnchor,
  /** The web app's address of the result, from the site root (`/o/<org>/specs/...`). */
  url: z.string().max(1000),
  updatedAt: Timestamp,
  /** With `place`, for what is in a feature document: the feature's state in that place. */
  place: z.strictObject({ state: z.enum(PLACE_STATES), since: z.iso.date().nullable() }).optional(),
  /** Documents: the rules in the words shown that the code does not follow today, each with what is known of it. Absent for none, and for a token of no person. */
  codeToday: z
    .array(z.strictObject({ place: z.string().max(SPECS_SEARCH_LIMITS.codeTodayPlaceChars), known: z.array(CodeToday).min(1).max(CODE_TODAY_LIMITS.reasons) }))
    .min(1)
    .max(SPECS_SEARCH_LIMITS.codeToday)
    .optional(),
})
export type SpecsSearchResult = z.infer<typeof SpecsSearchResult>

/** A thing found by its name or its key (`SPECS_SEARCH_NAMED_KINDS`). */
export const SpecsSearchNamed = z.strictObject({
  kind: z.enum(SPECS_SEARCH_NAMED_KINDS),
  objectId: Id,
  /** null: a file of the organisation's own knowledge. */
  projectId: Id.nullable(),
  projectKey: z.string().max(6).nullable(),
  /** The name of the programme it belongs to (SGN-4); absent for what is a project's. */
  programme: z.string().max(120).optional(),
  /** `FB-12`, `THM-3`, `CR-4`, `BUG-7`; null for what people know by its name alone. */
  key: z.string().max(20).nullable(),
  title: z.string().max(300),
  /** What was typed is this name or key, and nothing more. */
  exact: z.boolean(),
  /** The web app's address of the thing, from the site root. */
  url: z.string().max(1000),
  updatedAt: Timestamp,
})
export type SpecsSearchNamed = z.infer<typeof SpecsSearchNamed>

export const SpecsSearchPage = z.strictObject({
  items: z.array(SpecsSearchResult).max(SPECS_SEARCH_LIMITS.pageMax),
  /** On the first page of a search of a person who is signed in, without filters other than `project:`: what has this name. */
  named: z.array(SpecsSearchNamed).max(SPECS_SEARCH_LIMITS.named).optional(),
  /** When nothing was found, and a word was probably mistyped: the search that finds something ("invoice" for "invoise"). */
  instead: z.string().max(4 * SPECS_SEARCH_LIMITS.queryChars).optional(),
  /** Nothing holds all of the words: the items hold the most of them. Only when `partly` was asked for. */
  partly: z.literal(true).optional(),
  /** null on the last page, and after the tenth. */
  nextCursor: z.string().max(64).nullable(),
})
export type SpecsSearchPage = z.infer<typeof SpecsSearchPage>

export const SPECS_SEARCH_ROUTES = {
  'specs.search.query': defineRoute({
    id: 'specs.search.query',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/specs-search',
    params: z.strictObject({ orgId: Id }),
    query: SpecsSearchQuery,
    response: SpecsSearchPage,
    auth: 'session_or_token',
    scopes: ['specs:read'],
    scope: 'org',
  }),
} as const
