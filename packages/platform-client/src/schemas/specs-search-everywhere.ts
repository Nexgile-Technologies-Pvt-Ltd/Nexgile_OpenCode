/**
 * EAS-5 (#2279): one search with a tab for each kind, which also finds words inside files of Knowledge and messages of Feedback.
 *
 * GET /api/v1/orgs/:orgId/specs-search/everywhere?q=&projectId=&tab=&since=&place=&cursor=&limit=&partly=   specs.search.everywhere
 * GET /api/v1/orgs/:orgId/spec-projects/:projectId/code-search?q=                                          specs.search.code
 *
 * - `q`, `projectId`, `place`, `partly`: as `specs.search.query` takes them, with the same filters in the words. A filter other than
 *   `project:` speaks of documents, comments and items, so Knowledge, Feedback and what is found by its name have nothing then.
 * - `tab`: one kind alone, in pages of `limit` (20 by default); without it the best of each kind, at most `all` of them, in one page.
 * - `since`: only what is not older than so many days.
 *
 * `tabs` says how many each kind has, for this person: what they may not open is neither shown nor counted. A tab that is not there is one
 * they have not got: its place is switched off, or a token may not read it. `missing` are the kinds whose index gave no answer in time.
 *
 * A signed-in person, or a token with `specs:read`; Knowledge needs `knowledge:read` too, and Feedback and what is found by its name are for
 * people alone. 60 searches a minute per person, 120 per API token.
 *
 * The code has a request of its own, since only the machine of the project's agent can search it: `state` says what came of it.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'
import { FEEDBACK_SOURCES, FEEDBACK_STATUSES } from './specs-feedback.ts'
import { KnowledgeHit } from './specs-knowledge.ts'
import { SPECS_SEARCH_LIMITS, SpecsSearchNamed, SpecsSearchQuery, SpecsSearchResult, SpecsSearchSnippet } from './specs-search.ts'

/** The kinds in the order of their tabs. */
export const SEARCH_TABS = ['requirements', 'designs', 'knowledge', 'feedback', 'work', 'tests', 'comments', 'code', 'skills'] as const
export type SearchTab = (typeof SEARCH_TABS)[number]

export const SEARCH_EVERYWHERE_LIMITS = {
  /** Results of the page "All". */
  all: 20,
  /** Of one kind among them, at most. */
  ofKind: 10,
  /** Days that `since` takes. */
  sinceDaysMax: 3_650,
  /** Characters of the passage that stands beside the results. */
  aroundChars: 1_600,
  perPersonPerMinute: 60,
  /** Passages of code. */
  code: 20,
  codeTextChars: 4_000,
  /** Repositories that are named as not searched. */
  codeNamed: 20,
} as const

export const SearchEverywhereQuery = SpecsSearchQuery.omit({ type: true, limit: true }).extend({
  tab: z.enum(SEARCH_TABS).exclude(['code']).optional(),
  since: z.coerce.number().int().min(1).max(SEARCH_EVERYWHERE_LIMITS.sinceDaysMax).optional(),
  limit: z.coerce.number().int().min(1).max(SPECS_SEARCH_LIMITS.pageMax).default(SPECS_SEARCH_LIMITS.pageDefault),
})
export type SearchEverywhereQuery = z.input<typeof SearchEverywhereQuery>

const Tab = z.enum(SEARCH_TABS)
/** The whole passage with its line breaks, cut around the words when it is long; absent for what has no text of its own. */
const around = { around: SpecsSearchSnippet.optional() }
/** What was found counts no more: its feature is retired, its item canceled, its file replaced, withdrawn or not valid today. It comes after what holds. */
const past = { past: z.literal(true).optional() }

/** A document, a comment, an item, a test or an open point, as `specs.search.query` answers it. */
export const SearchPassage = z.strictObject({
  kind: z.literal('passage'),
  tab: Tab,
  hit: SpecsSearchResult,
  /** The criterion that has the words, by its ID (`AC-INV-002.5`): the address opens at it. */
  criterion: z.string().max(200).optional(),
  ...around,
  ...past,
})
export type SearchPassage = z.infer<typeof SearchPassage>

/** A passage of a file of Knowledge. */
export const SearchKnowledge = z.strictObject({
  kind: z.literal('knowledge'),
  tab: Tab,
  hit: KnowledgeHit.omit({ snippet: true, score: true }),
  /** null: one of the organisation's own files. */
  projectKey: z.string().max(6).nullable(),
  snippet: SpecsSearchSnippet,
  url: z.string().max(1000),
  /** When the original was changed, where its source says that, or when this version was added. */
  changedAt: Timestamp,
  /** How many passages of the file have the words; two of them at most are shown. */
  passages: z.number().int().min(1),
  ...around,
  ...past,
})
export type SearchKnowledge = z.infer<typeof SearchKnowledge>

/** A message of Feedback. */
export const SearchFeedback = z.strictObject({
  kind: z.literal('feedback'),
  tab: Tab,
  id: Id,
  projectId: Id,
  projectKey: z.string().max(6),
  key: z.string().max(20),
  title: z.string().max(300),
  source: z.enum(FEEDBACK_SOURCES),
  status: z.enum(FEEDBACK_STATUSES),
  snippet: SpecsSearchSnippet,
  url: z.string().max(1000),
  /** When it came, or came the last time. */
  sentAt: Timestamp,
  ...around,
  ...past,
})
export type SearchFeedback = z.infer<typeof SearchFeedback>

/** What has the words as its name or its key, and no passage with them. */
export const SearchNamed = z.strictObject({ kind: z.literal('named'), /** null: a project. */ tab: Tab.nullable(), hit: SpecsSearchNamed })
export type SearchNamed = z.infer<typeof SearchNamed>

export const SearchEverywhereItem = z.discriminatedUnion('kind', [SearchPassage, SearchKnowledge, SearchFeedback, SearchNamed])
export type SearchEverywhereItem = z.infer<typeof SearchEverywhereItem>

export const SearchEverywherePage = z.strictObject({
  /** How many of all kinds together, projects too. */
  total: z.number().int().min(0),
  tabs: z.array(z.strictObject({ tab: Tab, count: z.number().int().min(0) })).max(SEARCH_TABS.length),
  items: z.array(SearchEverywhereItem).max(SPECS_SEARCH_LIMITS.pageMax),
  /** The kinds whose index did not answer: nothing of them is counted or shown. */
  missing: z.array(Tab).max(SEARCH_TABS.length).optional(),
  /** Sources of Knowledge that did not say in time who may open files of theirs that match, so these are left out. */
  notChecked: z.array(z.string().max(300)).max(20).optional(),
  instead: z.string().max(4 * SPECS_SEARCH_LIMITS.queryChars).optional(),
  partly: z.literal(true).optional(),
  /** null for "All", on the last page and after the tenth. */
  nextCursor: z.string().max(64).nullable(),
})
export type SearchEverywherePage = z.infer<typeof SearchEverywherePage>

/**
 * What came of a search in the code: it was searched; the project has no repository; its machine is asleep (nothing wakes it for a search) or
 * did not answer; or none of the words can be looked for.
 */
export const CODE_SEARCH_STATES = ['searched', 'no_repository', 'asleep', 'no_answer', 'no_words'] as const
export type CodeSearchState = (typeof CODE_SEARCH_STATES)[number]

export const SearchCodePage = z.strictObject({
  state: z.enum(CODE_SEARCH_STATES),
  items: z
    .array(
      z.strictObject({
        repository: z.string().max(300),
        path: z.string().max(1_024),
        startLine: z.number().int().min(0),
        endLine: z.number().int().min(0),
        /** The line with the words. */
        line: z.number().int().min(0),
        symbols: z.array(z.string().max(300)).max(5),
        /** The passage, with credentials masked; null when it cannot be shown. */
        text: z.string().max(SEARCH_EVERYWHERE_LIMITS.codeTextChars).nullable(),
        marks: SpecsSearchSnippet.shape.marks,
        /** The commit its index is of. */
        commit: z.string().max(64).nullable(),
        /** The file at this line, where its Git server has such an address. */
        url: z.string().max(3_000).nullable(),
      }),
    )
    .max(SEARCH_EVERYWHERE_LIMITS.code),
  /** Repositories that were not searched, and why: it is being read for the first time, the person may not read it, or it could not be. */
  notSearched: z.array(z.strictObject({ repository: z.string().max(300), why: z.enum(['reading', 'not_readable', 'failed']) })).max(SEARCH_EVERYWHERE_LIMITS.codeNamed),
  /** The platform's own index had the others (WIS-1); these are only in the machine of the project's agent, which sleeps or said nothing. */
  machine: z.strictObject({ state: z.enum(['asleep', 'no_answer']), repositories: z.array(z.string().max(300)).max(SEARCH_EVERYWHERE_LIMITS.codeNamed), count: z.number().int().min(1) }).optional(),
})
export type SearchCodePage = z.infer<typeof SearchCodePage>

export const SPECS_SEARCH_EVERYWHERE_ROUTES = {
  'specs.search.everywhere': defineRoute({
    id: 'specs.search.everywhere',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/specs-search/everywhere',
    params: z.strictObject({ orgId: Id }),
    query: SearchEverywhereQuery,
    response: SearchEverywherePage,
    auth: 'session_or_token',
    scopes: ['specs:read'],
    scope: 'org',
  }),
  'specs.search.code': defineRoute({
    id: 'specs.search.code',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/code-search',
    params: z.strictObject({ orgId: Id, projectId: Id }),
    query: z.strictObject({ q: SpecsSearchQuery.shape.q }),
    response: SearchCodePage,
    auth: 'session',
    scope: 'org',
  }),
} as const
