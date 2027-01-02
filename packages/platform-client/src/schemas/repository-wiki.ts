/**
 * The wiki of a repository, which keeps itself up to date (WIS-3; docs/cloud/repository-wiki.md): pages that say what the code is, how
 * its parts work together, how to start and test it, the main ways through it, its data, its interfaces and where to begin for ten
 * usual tasks. Behind each sentence stand the lines that show it.
 *
 * GET    /api/v1/orgs/:orgId/wikis                                                   wiki.list            repo.list
 * GET    /api/v1/orgs/:orgId/wiki-settings                                           wiki.org.get         repo.list
 * PUT    /api/v1/orgs/:orgId/wiki-settings                                           wiki.org.put         org.update
 * GET    /api/v1/orgs/:orgId/repositories/:repositoryId/wiki                         wiki.get             repo.list
 * GET    /api/v1/orgs/:orgId/repositories/:repositoryId/wiki/pages/:page             wiki.page.get        repo.list
 * GET    /api/v1/orgs/:orgId/repositories/:repositoryId/wiki/search                  wiki.search          repo.list
 * POST   /api/v1/orgs/:orgId/repositories/:repositoryId/wiki/runs                    wiki.write           wiki.manage
 * POST   /api/v1/orgs/:orgId/repositories/:repositoryId/wiki/runs/stop               wiki.stop            wiki.manage
 * PUT    /api/v1/orgs/:orgId/repositories/:repositoryId/wiki/settings                wiki.settings.put    wiki.manage
 * DELETE /api/v1/orgs/:orgId/repositories/:repositoryId/wiki                         wiki.delete          wiki.manage
 * PUT    /api/v1/orgs/:orgId/repositories/:repositoryId/wiki/pages/:page             wiki.page.put        wiki.edit
 * POST   /api/v1/orgs/:orgId/repositories/:repositoryId/wiki/pages/:page/decisions   wiki.page.decide     wiki.edit
 * POST   /api/v1/orgs/:orgId/repositories/:repositoryId/wiki/pull-request            wiki.pullRequest     wiki.edit
 *
 * The four that read take a personal or a service token with `wiki:read`. A person who may not open the repository at its Git host
 * gets 404 for its wiki when the organisation wants that checked (`git.settings`), as for a repository that is not there. While
 * `cloud.repository_wiki` is off every route answers 403 `feature_disabled`.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { GIT_PROVIDERS } from './git.ts'
import { Id, isOneLine, Locale, noBidiControls, Page, PageQuery, Timestamp } from './common.ts'

/** The usual pages, in their order; `flow` is one way through the code, `area` a part of a large repository, `own` a page that the file `.nexgile/wiki.yaml` names. */
export const WIKI_PAGE_KINDS = ['overview', 'parts', 'area', 'setup', 'flows', 'flow', 'data', 'interfaces', 'tasks', 'own'] as const
export type WikiPageKind = (typeof WIKI_PAGE_KINDS)[number]
/** What a person can leave out in the settings: each of the usual pages but the first. */
export const WIKI_USUAL_PAGES = ['overview', 'parts', 'setup', 'flows', 'data', 'interfaces', 'tasks'] as const
export type WikiUsualPage = (typeof WIKI_USUAL_PAGES)[number]

/** How often the pages are written again at most. */
export const WIKI_PACES = ['push', 'hour', 'day', 'week'] as const
export type WikiPace = (typeof WIKI_PACES)[number]

export const WIKI_LIMITS = {
  pages: 1_000,
  sections: 60,
  pageChars: 60_000,
  slugChars: 120,
  titleChars: 200,
  leftOut: 50,
  /** Longer patterns are not read (`PATTERN_MAX_CHARS` of `.gitignore`). */
  folderChars: 250,
  audienceChars: 120,
  usdMin: 0.5,
  usdMax: 10_000,
} as const

/** The last part of a page's address: lower-case letters of any script, numbers and `-`. */
export const WikiSlug = z.string().min(1).max(WIKI_LIMITS.slugChars).regex(/^[\p{L}\p{M}\p{N}]+(?:-[\p{L}\p{M}\p{N}]+)*$/u)

// ── what stands on a page ───────────────────────────────────────────────────

export const WikiSpan = z.strictObject({ text: z.string().max(WIKI_LIMITS.pageChars), style: z.enum(['code', 'strong', 'em']).optional() })
export type WikiSpan = z.infer<typeof WikiSpan>
/** Places in the section's `lines`. */
const Lines = z.array(z.number().int().min(0).max(1_000)).max(200)
/** A sentence, with the lines that show it; none when a person wrote it without. */
export const WikiClaim = z.strictObject({ spans: z.array(WikiSpan).max(500), lines: Lines })
export type WikiClaim = z.infer<typeof WikiClaim>

export const WikiBlock = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('heading'), text: z.string().max(WIKI_LIMITS.titleChars) }),
  z.strictObject({ type: z.literal('text'), claims: z.array(WikiClaim).max(2_000) }),
  z.strictObject({ type: z.literal('list'), isOrdered: z.boolean(), items: z.array(WikiClaim).max(2_000) }),
  z.strictObject({ type: z.literal('table'), head: z.array(z.array(WikiSpan).max(500)).max(100).nullable(), rows: z.array(z.strictObject({ cells: z.array(z.array(WikiSpan).max(500)).max(100), lines: Lines })).max(2_000) }),
  z.strictObject({ type: z.literal('code'), language: z.string().max(40), text: z.string().max(WIKI_LIMITS.pageChars), lines: Lines }),
  z.strictObject({
    type: z.literal('picture'),
    boxes: z.array(z.strictObject({ name: z.string().max(120), lines: Lines })).max(100),
    /** `from` and `to`: places in `boxes`. */
    arrows: z.array(z.strictObject({ from: z.number().int().min(0).max(100), to: z.number().int().min(0).max(100), label: z.string().max(200), lines: Lines })).max(200),
  }),
])
export type WikiBlock = z.infer<typeof WikiBlock>

export const WikiLines = z.strictObject({
  path: z.string().max(1_000),
  from: z.number().int().min(1),
  to: z.number().int().min(1),
  /** Where the Git host shows them, at the commit that the wiki was checked with; null where its pages are not known. */
  url: z.string().max(4_096).nullable(),
  /** They read otherwise now than when the sentence was written. */
  isChanged: z.boolean(),
})
export type WikiLines = z.infer<typeof WikiLines>

const Person = z.strictObject({ id: Id.nullable(), name: z.string().max(200).nullable() })

export const WikiSection = z.strictObject({
  id: Id,
  /** The part of an address behind `#`; the same as long as the heading is. */
  anchor: z.string().max(160),
  heading: z.string().max(WIKI_LIMITS.titleChars),
  blocks: z.array(WikiBlock).max(200),
  lines: z.array(WikiLines).max(200),
  /** Null: the agent wrote it. */
  byHand: z.strictObject({ by: Person, at: Timestamp }).nullable(),
  /** The code beside a part that a person wrote is another one now: what the agent would write in its place, when it could. */
  toLookAt: z.strictObject({ commit: z.string().max(64), at: Timestamp, blocks: z.array(WikiBlock).max(200).nullable(), lines: z.array(WikiLines).max(200) }).nullable(),
})
export type WikiSection = z.infer<typeof WikiSection>

export const WikiPage = z.strictObject({
  slug: WikiSlug,
  title: z.string().max(WIKI_LIMITS.titleChars),
  kind: z.enum(WIKI_PAGE_KINDS),
  sections: z.array(WikiSection).max(WIKI_LIMITS.sections),
  /** The page as it is written, for whoever changes it. */
  text: z.string().max(200_000),
  /** The commit that its lines were compared with last. */
  commit: z.string().max(64),
  checkedAt: Timestamp,
  writtenAt: Timestamp,
  version: z.number().int().min(1),
})
export type WikiPage = z.infer<typeof WikiPage>

export const WikiPageEntry = z.strictObject({
  slug: WikiSlug,
  title: z.string().max(WIKI_LIMITS.titleChars),
  kind: z.enum(WIKI_PAGE_KINDS),
  /** The page that it stands under. */
  parent: WikiSlug.nullable(),
  /** Parts that somebody wrote by hand and that want a look. */
  toLookAt: z.number().int().min(0),
})
export type WikiPageEntry = z.infer<typeof WikiPageEntry>

// ── the wiki ────────────────────────────────────────────────────────────────

/**
 * Why a run ended before its end, or why none begins.
 * - `no_model`: no connection to an AI provider that the service itself reaches; `credentials`, `balance`, `busy`, `model`: what the provider said;
 * - `answer`: the model answered in a way that could not be used; `limit`, `org_limit`: the month's money of this wiki, or of all of them, is spent;
 * - `budget`: a budget of the organisation is used up (docs/cloud/budgets.md): it goes on when its next day, week or month begins;
 * - `host`, `host_access`: the Git host did not answer, or does not let us in; `empty`: nothing in the repository to write about;
 * - `no_branch`: the repository has no default branch; `gone`: it is not connected any more; `plain_server`: it is on a Git server without an
 *   interface that gives single files; `stopped`: a person stopped it; `failed`: something of ours.
 */
export const WIKI_PROBLEMS = ['no_model', 'credentials', 'balance', 'busy', 'model', 'answer', 'limit', 'org_limit', 'budget', 'host', 'host_access', 'empty', 'no_branch', 'gone', 'plain_server', 'stopped', 'failed'] as const
export type WikiProblem = (typeof WIKI_PROBLEMS)[number]

export const WikiSettings = z.strictObject({
  /** Off: nothing is written again by itself; what is there can be read. */
  isOn: z.boolean(),
  pace: z.enum(WIKI_PACES),
  /** The most that the model may cost for this wiki in a month (UTC). */
  monthlyUsd: z.number().min(WIKI_LIMITS.usdMin).max(WIKI_LIMITS.usdMax),
  /** Whom it is written for, in words. */
  audience: z.string().max(WIKI_LIMITS.audienceChars),
  language: Locale,
  /** Folders and files that it says nothing of. */
  leftOut: z.array(z.string().min(1).max(WIKI_LIMITS.folderChars)).max(WIKI_LIMITS.leftOut),
  /** Null: the model of the organisation's connection. */
  model: z.string().max(200).nullable(),
})
export type WikiSettings = z.infer<typeof WikiSettings>

/** What all wikis of an organisation may cost in a month before anybody sets anything. */
export const ORG_WIKI_USD = 100

/** What holds for one wiki before anybody sets anything. */
export const WIKI_DEFAULTS: WikiSettings = { isOn: true, pace: 'hour', monthlyUsd: 20, audience: '', language: 'en', leftOut: [], model: null }

/** What `.nexgile/wiki.yaml` in the repository says; it wins over the settings here. */
export const WikiFile = z.strictObject({
  says: z.array(z.enum(['audience', 'language', 'leftOut', 'pages', 'folder'])).max(5),
  audience: z.string().max(WIKI_LIMITS.audienceChars).optional(),
  language: z.string().max(35).optional(),
  leftOut: z.array(z.string().max(WIKI_LIMITS.folderChars)).max(WIKI_LIMITS.leftOut).optional(),
  /** What of it could not be read, in words. */
  mistakes: z.array(z.string().max(400)).max(20),
})
export type WikiFile = z.infer<typeof WikiFile>

export const WikiRun = z.strictObject({
  kind: z.enum(['first', 'update', 'all']),
  state: z.enum(['waiting', 'running', 'done', 'partly', 'failed', 'stopped']),
  problem: z.enum(WIKI_PROBLEMS).nullable(),
  /** Pages to write, and how many of them are. Null before it is known. */
  pages: z.number().int().min(0).nullable(),
  written: z.number().int().min(0),
  commit: z.string().max(64).nullable(),
  costUsd: z.number().min(0),
  startedAt: Timestamp,
  endedAt: Timestamp.nullable(),
})
export type WikiRun = z.infer<typeof WikiRun>

const Repository = z.strictObject({ id: Id, fullName: z.string().max(512), provider: z.enum(GIT_PROVIDERS), htmlUrl: z.string().max(2_048), defaultBranch: z.string().max(255).nullable() })

/** What the person may do. */
const May = z.strictObject({ manage: z.boolean(), edit: z.boolean() })

export const WikiPullRequest = z.strictObject({ number: z.number().int().min(1), url: z.string().max(2_048), state: z.enum(['open', 'merged', 'closed']), commit: z.string().max(64) })
export type WikiPullRequest = z.infer<typeof WikiPullRequest>

export const Wiki = z.strictObject({
  repository: Repository,
  /** Null: there is no wiki yet. */
  settings: WikiSettings.nullable(),
  file: WikiFile.nullable(),
  version: z.number().int().min(0),
  /** The commit that the pages were compared with last; null before the first page. */
  commit: z.string().max(64).nullable(),
  checkedAt: Timestamp.nullable(),
  /** The pages in their order, each behind the one that it stands under. */
  pages: z.array(WikiPageEntry).max(WIKI_LIMITS.pages),
  run: WikiRun.nullable(),
  /** The last run that wrote after a push. */
  lastUpdate: z.strictObject({ pages: z.number().int().min(0), of: z.number().int().min(0), at: Timestamp }).nullable(),
  /** When it is written again; null when nothing waits. */
  nextAt: Timestamp.nullable(),
  month: z.strictObject({ usd: z.number().min(0), limitUsd: z.number().min(0), resetsAt: Timestamp }),
  /** Files that the pages say nothing of, because the repository has more than one run reads. */
  unread: z.strictObject({ files: z.number().int().min(0), folders: z.array(z.string().max(1_000)).max(20) }).nullable(),
  pullRequest: WikiPullRequest.nullable(),
  /** Why no page can be written now, before anybody tries. */
  problem: z.enum(WIKI_PROBLEMS).nullable(),
  /** The models that can write it. */
  models: z.array(z.string().max(200)).max(200),
  may: May,
})
export type Wiki = z.infer<typeof Wiki>

export const WikiEntry = z.strictObject({
  repository: Repository,
  state: z.enum(['none', 'writing', 'ready', 'failed']),
  pages: z.number().int().min(0),
  commit: z.string().max(64).nullable(),
  checkedAt: Timestamp.nullable(),
  toLookAt: z.number().int().min(0),
})
export type WikiEntry = z.infer<typeof WikiEntry>

export const WikiHit = z.strictObject({
  page: WikiSlug,
  title: z.string().max(WIKI_LIMITS.titleChars),
  heading: z.string().max(WIKI_LIMITS.titleChars),
  anchor: z.string().max(160),
  /** A piece of the text with the words in it. */
  text: z.string().max(400),
})
export type WikiHit = z.infer<typeof WikiHit>

export const OrgWikiSettings = z.strictObject({
  /** A repository that is connected gets its wiki by itself. */
  isAutomatic: z.boolean(),
  /** The most that the model may cost for all wikis of the organisation in a month (UTC). */
  monthlyUsd: z.number().min(WIKI_LIMITS.usdMin).max(WIKI_LIMITS.usdMax),
})
export type OrgWikiSettings = z.infer<typeof OrgWikiSettings>

// ── bodies ──────────────────────────────────────────────────────────────────

const Version = z.number().int().min(0).max(2_147_483_647)
const Words = z.string().trim().refine(isOneLine, { message: 'must be one line' }).refine(noBidiControls, { message: 'must not contain bidirectional control characters' })
/** `legacy/`, `docs/old`, `*.sql`: the syntax of `.gitignore`. */
const Folder = Words.pipe(z.string().min(1).max(WIKI_LIMITS.folderChars))
export const WikiSettingsBody = z.strictObject({
  expectedVersion: Version,
  isOn: z.boolean(),
  pace: z.enum(WIKI_PACES),
  monthlyUsd: z.number().min(WIKI_LIMITS.usdMin).max(WIKI_LIMITS.usdMax),
  audience: Words.pipe(z.string().max(WIKI_LIMITS.audienceChars)),
  language: Locale,
  leftOut: z.array(Folder).max(WIKI_LIMITS.leftOut),
  model: z.string().min(1).max(200).nullable(),
})
export type WikiSettingsBody = z.input<typeof WikiSettingsBody>
export const WikiPageBody = z.strictObject({ expectedVersion: Version, text: z.string().min(1).max(WIKI_LIMITS.pageChars) })
/** `right`: what the person wrote holds for the code of now; `take`: what the agent would write takes its place. */
export const WikiDecisionBody = z.strictObject({ expectedVersion: Version, section: Id, decision: z.enum(['right', 'take']) })
export const OrgWikiSettingsBody = z.strictObject({ expectedVersion: Version, isAutomatic: z.boolean(), monthlyUsd: z.number().min(WIKI_LIMITS.usdMin).max(WIKI_LIMITS.usdMax) })

const Org = z.strictObject({ orgId: Id })
const InRepository = Org.extend({ repositoryId: Id })
const OnPage = InRepository.extend({ page: WikiSlug })
const Answer = z.strictObject({ wiki: Wiki })
const PageAnswer = z.strictObject({ page: WikiPage })
const OrgAnswer = z.strictObject({ settings: OrgWikiSettings, version: z.number().int().min(0), monthUsd: z.number().min(0), may: z.strictObject({ manage: z.boolean() }), problem: z.enum(WIKI_PROBLEMS).nullable() })
const at = '/api/v1/orgs/:orgId/repositories/:repositoryId/wiki' as const
const reads = { auth: 'session_or_token', scopes: ['wiki:read'], scope: 'org' } as const
const people = { auth: 'session', scope: 'org' } as const

export const REPOSITORY_WIKI_ROUTES = {
  'wiki.list': defineRoute({
    id: 'wiki.list', method: 'GET', path: '/api/v1/orgs/:orgId/wikis', params: Org,
    query: PageQuery.extend({ query: z.string().min(1).max(100).optional() }),
    response: Page(WikiEntry), ...reads,
  }),
  'wiki.org.get': defineRoute({ id: 'wiki.org.get', method: 'GET', path: '/api/v1/orgs/:orgId/wiki-settings', params: Org, response: OrgAnswer, ...people }),
  'wiki.org.put': defineRoute({ id: 'wiki.org.put', method: 'PUT', path: '/api/v1/orgs/:orgId/wiki-settings', params: Org, body: OrgWikiSettingsBody, response: OrgAnswer, ...people, idempotency: 'supported' }),
  'wiki.get': defineRoute({ id: 'wiki.get', method: 'GET', path: at, params: InRepository, response: Answer, ...reads }),
  'wiki.page.get': defineRoute({ id: 'wiki.page.get', method: 'GET', path: `${at}/pages/:page`, params: OnPage, response: PageAnswer, ...reads }),
  'wiki.search': defineRoute({
    id: 'wiki.search', method: 'GET', path: `${at}/search`, params: InRepository, query: z.strictObject({ q: z.string().trim().min(1).max(200) }),
    response: z.strictObject({ hits: z.array(WikiHit).max(50) }), ...reads,
  }),
  'wiki.write': defineRoute({
    id: 'wiki.write', method: 'POST', path: `${at}/runs`, params: InRepository,
    /** `isAll`: every page anew, also those whose lines are the same. What a person wrote stays. */
    body: z.strictObject({ isAll: z.boolean().default(false) }), response: Answer, status: 202, idempotency: 'supported', ...people,
  }),
  'wiki.stop': defineRoute({ id: 'wiki.stop', method: 'POST', path: `${at}/runs/stop`, params: InRepository, response: Answer, ...people }),
  'wiki.settings.put': defineRoute({ id: 'wiki.settings.put', method: 'PUT', path: `${at}/settings`, params: InRepository, body: WikiSettingsBody, response: Answer, ...people, idempotency: 'supported' }),
  'wiki.delete': defineRoute({ id: 'wiki.delete', method: 'DELETE', path: at, params: InRepository, response: Answer, ...people }),
  'wiki.page.put': defineRoute({ id: 'wiki.page.put', method: 'PUT', path: `${at}/pages/:page`, params: OnPage, body: WikiPageBody, response: PageAnswer, answerSeconds: 60, ...people, idempotency: 'supported' }),
  'wiki.page.decide': defineRoute({ id: 'wiki.page.decide', method: 'POST', path: `${at}/pages/:page/decisions`, params: OnPage, body: WikiDecisionBody, response: PageAnswer, answerSeconds: 60, ...people, idempotency: 'supported' }),
  'wiki.pullRequest': defineRoute({ id: 'wiki.pullRequest', method: 'POST', path: `${at}/pull-request`, params: InRepository, response: z.strictObject({ pullRequest: WikiPullRequest, isNew: z.boolean() }), answerSeconds: 110, ...people }),
} as const
