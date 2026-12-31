/** The rows of the searches of repositories (SCN-2, migration "code_searches"). Every function works in a transaction of the organisation. */
import { createJobQueue, type Db, type OrgTx } from '@nexgile/db'
import type { CodeSearchCounts, CodeSearchKind, CodeSearchNotRead, CodeSearchReason, CodeSearchScope, CodeSearchStatus, CodeSearchTrigger } from '@nexgile/platform-client'
import type { LeftOutWhy } from '@nexgile/shared/security-scan/survey'
import type { CodeWindow } from '@nexgile/shared/security-scan/fingerprint'
import type { DisproveAnswer, SearchPicture, Suspicion } from '@nexgile/spec-model/agent-jobs-search'
import type { Usage } from '../../review/ask.ts'
import { utcDay } from '../../specs/agent-jobs/limits.ts'
import type { RepositoryRow } from '../../wiki/store.ts'
import type { Claim, PartFile } from './plan.ts'

export const RUN_JOB = 'code_search.run'
export const RUN_MAX_ATTEMPTS = 5

export type SearchStep = 'survey' | 'targets' | 'follow' | 'disprove' | 'write'
export type PartStep = 'targets' | 'follow' | 'disprove'

/** What a program found out before an agent read anything. */
export interface SearchFacts {
  files: number
  lines: number
  /** Of the files with something marked in them. Missing in a search of before. */
  bytes?: number
  /** Ways in, and marked places. */
  ways: number
  places: number
  parts: number
  languages: Array<{ language: string; files: number }>
  folders: Array<{ path: string; files: number }>
  leftOut: Array<{ why: LeftOutWhy; files: number; examples: string[] }>
  /** The team's file for the search, when there is one. */
  notesFile: string | null
  hasPageNotes: boolean
  /** For a search of what changed: which files are others now or gone. Null: everything was read. */
  changed: string[] | null
  /** More changed than that list holds: every known finding is looked at again. */
  changedMore: boolean
  /** Parts that matter most, by the first question. */
  targets: number | null
  /** Marked places alone, without the ways in. Missing in a search of before. */
  marks?: number
  /** Languages of which no program marked a place. Missing in a search of before, as `tests`. */
  unknown?: string[]
  /** For missing tests: files with tests, and what the repository's own coverage file says. */
  tests?: { files: number; coverage: { file: string; percent: number } | null } | null
}

export interface SearchRow {
  id: string
  orgId: string
  repositoryId: string
  search: CodeSearchKind
  scope: CodeSearchScope
  trigger: CodeSearchTrigger
  requestedBy: string | null
  branch: string
  commitSha: string | null
  sinceSha: string | null
  status: CodeSearchStatus
  step: SearchStep
  reason: CodeSearchReason | null
  tries: number
  takenOver: number
  holder: string | null
  heldUntil: Date | null
  waitsUntil: Date | null
  workspaceId: string | null
  limitUsd: number
  estimateUsd: number | null
  expectedUsd: number | null
  costUsd: number
  model: string | null
  facts: SearchFacts | null
  picture: SearchPicture | null
  notes: string | null
  counts: Partial<CodeSearchCounts>
  notRead: Array<{ title: string; files: number; why: CodeSearchNotRead }>
  workedMs: number
  createdAt: Date
  startedAt: Date | null
  begunAt: Date | null
  finishedAt: Date | null
}

/** What is to be disproved, or looked at again. */
export interface PartClaims {
  claims: Claim[]
  known: Array<{ id: string; findingId: string; file: string; line: number | null; title: string; why: string; code: string }>
}
/** What an agent said, put right and without keys and passwords. */
export type PartAnswer =
  | { suspicions: Suspicion[]; left: number; notInCode: number; notRead: Array<{ file: string; why: string }> }
  | { claims: Array<Omit<DisproveAnswer['claims'][number], 'unused'> & { code: CodeWindow | null; /** Of a file that is used, what in it is not. */ pieces?: Array<{ name: string; code: CodeWindow | null }> }>; known: Array<DisproveAnswer['known'][number] & { code: CodeWindow | null }> }
  | { targets: number }

export interface PartRow {
  step: PartStep
  n: number
  rank: number
  title: string
  places: number
  sizeBytes: number
  files: PartFile[]
  look: string | null
  claims: PartClaims | null
  status: 'waits' | 'works' | 'done' | 'not_read'
  reason: CodeSearchNotRead | null
  tries: number
  asked: number
  answer: PartAnswer | null
  found: number
  expectedUsd: number
  maxCostUsd: number
  costUsd: number
}

const columns = (tx: OrgTx) => tx.fragment`
  id, org_id as "orgId", repository_id as "repositoryId", search, scope, trigger, requested_by as "requestedBy", branch, commit_sha as "commitSha", since_sha as "sinceSha", status, step, reason, tries,
  taken_over as "takenOver", holder, held_until as "heldUntil", waits_until as "waitsUntil", workspace_id as "workspaceId", limit_usd::float8 as "limitUsd", estimate_usd::float8 as "estimateUsd",
  expected_usd::float8 as "expectedUsd", cost_usd::float8 as "costUsd", model, facts, picture, notes, counts, not_read as "notRead", worked_ms::float8 as "workedMs", created_at as "createdAt",
  started_at as "startedAt", begun_at as "begunAt", finished_at as "finishedAt"`

export async function readSearch(tx: OrgTx, id: string, opts: { lock?: boolean } = {}): Promise<SearchRow | null> {
  const [row] = await tx.named('code_search.read')<SearchRow>`select ${columns(tx)} from code_searches where org_id = ${tx.orgId} and id = ${id} ${opts.lock ? tx.fragment`for update` : tx.fragment``}`
  return row ?? null
}

/** One decision at a time about the searches of a repository: a person who presses Start twice, and the clock at the same moment. */
export async function lockRepositorySearches(tx: OrgTx, repositoryId: string): Promise<void> {
  await tx.named('code_search.lock')`select pg_advisory_xact_lock(hashtextextended(${`code_searches:${tx.orgId}:${repositoryId}`}, 0))`
}

export async function openSearch(tx: OrgTx, repositoryId: string, search: CodeSearchKind): Promise<SearchRow | null> {
  const [row] = await tx.named('code_search.open')<SearchRow>`
    select ${columns(tx)} from code_searches where org_id = ${tx.orgId} and repository_id = ${repositoryId} and search = ${search} and status in ('queued', 'running', 'stopping') limit 1`
  return row ?? null
}

export async function newestSearch(tx: OrgTx, repositoryId: string, search: CodeSearchKind): Promise<SearchRow | null> {
  const [row] = await tx.named('code_search.newest')<SearchRow>`
    select ${columns(tx)} from code_searches where org_id = ${tx.orgId} and repository_id = ${repositoryId} and search = ${search} order by created_at desc, id desc limit 1`
  return row ?? null
}

/** The last search that came to its end, of this branch or else of the default branch: what changed is counted from its commit. */
export async function lastCompleted(tx: OrgTx, repositoryId: string, search: CodeSearchKind, branches: readonly string[]): Promise<SearchRow | null> {
  // one that had to leave out something of what changed is none to count from: the next search would never read it
  for (const branch of new Set(branches)) {
    const [row] = await tx.named('code_search.last_completed')<SearchRow>`
      select ${columns(tx)} from code_searches where org_id = ${tx.orgId} and repository_id = ${repositoryId} and search = ${search} and branch = ${branch} and status = 'completed' and (scope = 'all' or not_read = '[]')
      order by finished_at desc, id desc limit 1`
    if (row) return row
  }
  return null
}

export interface Page {
  repositoryId?: string
  search?: CodeSearchKind
  /** Null: every repository. */
  open: readonly string[] | null
  limit: number
  before: { at: Date; id: string } | null
}

export async function listSearches(tx: OrgTx, page: Page): Promise<SearchRow[]> {
  return tx.named('code_search.list')<SearchRow>`
    select ${columns(tx)} from code_searches s where s.org_id = ${tx.orgId}
      and (${page.repositoryId ?? null}::uuid is null or s.repository_id = ${page.repositoryId ?? null}::uuid)
      and (${page.search ?? null}::text is null or s.search = ${page.search ?? null}::text)
      and (${page.open === null} or s.repository_id = any(array(select value::uuid from jsonb_array_elements_text(${JSON.stringify(page.open ?? [])}::text::jsonb))))
      and exists (select 1 from repositories r where r.org_id = s.org_id and r.id = s.repository_id and r.removed_at is null)
      and (${page.before === null} or (s.created_at, s.id) < (${page.before?.at ?? new Date(0)}::timestamptz, ${page.before?.id ?? '00000000-0000-0000-0000-000000000000'}::uuid))
    order by s.created_at desc, s.id desc limit ${page.limit}`
}

/** Repositories in which something was searched, for the question which of them a person may open. */
export async function searchedRepositories(tx: OrgTx): Promise<string[]> {
  const rows = await tx.named('code_search.repositories')<{ id: string }>`
    select r.id from repositories r where r.org_id = ${tx.orgId} and r.removed_at is null and exists (select 1 from code_searches s where s.org_id = r.org_id and s.repository_id = r.id) order by r.id`
  return rows.map((row) => row.id)
}

export async function repositoryRow(tx: OrgTx, id: string): Promise<(RepositoryRow & { isRemoved: boolean }) | null> {
  const [row] = await tx.named('code_search.repository')<RepositoryRow & { isRemoved: boolean }>`
    select id, installation_id as "installationId", provider, full_name as "fullName", default_branch as "defaultBranch", html_url as "htmlUrl", removed_at is not null as "isRemoved"
    from repositories where org_id = ${tx.orgId} and id = ${id} and provider <> 'import'`
  return row ?? null
}

export interface NewSearch {
  repositoryId: string
  search: CodeSearchKind
  scope: CodeSearchScope
  trigger: CodeSearchTrigger
  requestedBy: string | null
  branch: string
  since: string | null
  limitUsd: number
  estimateUsd: number | null
  pageNotes: string | null
}

export async function insertSearch(tx: OrgTx, s: NewSearch, at: Date): Promise<string> {
  const id = Bun.randomUUIDv7()
  // what earlier ones would go on with is of no use any more, and it quotes the code
  await tx.named('code_search.forget_parts')`
    delete from code_search_parts p using code_searches s where p.org_id = ${tx.orgId} and s.org_id = p.org_id and s.id = p.search_id and s.repository_id = ${s.repositoryId} and s.search = ${s.search}`
  await tx.named('code_search.insert')`
    insert into code_searches (org_id, id, repository_id, search, scope, trigger, requested_by, branch, since_sha, status, limit_usd, estimate_usd, expected_usd, notes, created_at, updated_at)
    values (${tx.orgId}, ${id}, ${s.repositoryId}, ${s.search}, ${s.scope}, ${s.trigger}, ${s.requestedBy}, ${s.branch}, ${s.since}, 'queued', ${s.limitUsd}, ${s.estimateUsd}, ${s.estimateUsd}, ${s.pageNotes}, ${at}, ${at})`
  return id
}

// ── parts ───────────────────────────────────────────────────────────────────

const partColumns = (tx: OrgTx) => tx.fragment`
  step, n, rank, title, places, size_bytes::float8 as "sizeBytes", files, look, claims, status, reason, tries, asked, answer, found, expected_usd::float8 as "expectedUsd", max_cost_usd::float8 as "maxCostUsd", cost_usd::float8 as "costUsd"`

/** `withAnswers` false: without what they quote of the code, which is much. */
export async function partsOfStep(tx: OrgTx, searchId: string, step: PartStep): Promise<PartRow[]> {
  return tx.named('code_search.parts')<PartRow>`select ${partColumns(tx)} from code_search_parts where org_id = ${tx.orgId} and search_id = ${searchId} and step = ${step} order by rank, n`
}

export async function readPart(tx: OrgTx, searchId: string, step: PartStep, n: number): Promise<PartRow | null> {
  const [row] = await tx.named('code_search.part')<PartRow>`select ${partColumns(tx)} from code_search_parts where org_id = ${tx.orgId} and search_id = ${searchId} and step = ${step} and n = ${n}`
  return row ?? null
}

export type NewPart = Pick<PartRow, 'step' | 'n' | 'rank' | 'title' | 'places' | 'sizeBytes' | 'files' | 'claims' | 'expectedUsd'>

export async function insertParts(tx: OrgTx, searchId: string, parts: readonly NewPart[]): Promise<void> {
  for (let i = 0; i < parts.length; i += 200) {
    await tx.named('code_search.parts_insert')`
      insert into code_search_parts (org_id, search_id, step, n, rank, title, places, size_bytes, files, claims, expected_usd)
      select ${tx.orgId}::uuid, ${searchId}::uuid, r.step, r.n, r.rank, r.title, r.places, r."sizeBytes", r.files, nullif(r.claims, 'null'), r."expectedUsd"
      from jsonb_to_recordset(${JSON.stringify(parts.slice(i, i + 200))}::text::jsonb) as r(step text, n integer, rank integer, title text, places integer, "sizeBytes" bigint, files jsonb, claims jsonb, "expectedUsd" numeric)`
  }
}

export interface StepMoney {
  /** What the questions at work can still cost. */
  reserved: number
  /** What is expected of those that wait. */
  expected: number
  waits: number
  works: number
  done: number
}

export async function moneyOf(tx: OrgTx, searchId: string): Promise<Record<PartStep, StepMoney>> {
  const rows = await tx.named('code_search.money')<StepMoney & { step: PartStep }>`
    select step, coalesce(sum(max_cost_usd) filter (where status = 'works'), 0)::float8 as reserved, coalesce(sum(expected_usd) filter (where status in ('waits', 'works')), 0)::float8 as expected,
      count(*) filter (where status = 'waits')::int as waits, count(*) filter (where status = 'works')::int as works, count(*) filter (where status = 'done')::int as done
    from code_search_parts where org_id = ${tx.orgId} and search_id = ${searchId} group by step`
  const none = (): StepMoney => ({ reserved: 0, expected: 0, waits: 0, works: 0, done: 0 })
  const by = { targets: none(), follow: none(), disprove: none() }
  for (const { step, ...money } of rows) by[step] = money
  return by
}

/** The cost of an answer, whatever became of it. */
export async function addCost(tx: OrgTx, searchId: string, part: Pick<PartRow, 'step' | 'n'> | null, usage: Usage | null, now: Date): Promise<void> {
  if (!usage) return
  await tx.named('code_search.cost')`
    update code_searches set cost_usd = cost_usd + ${usage.costUsd}, day = ${utcDay(now.getTime()).start}::date, day_cost_usd = case when day = ${utcDay(now.getTime()).start}::date then day_cost_usd else 0 end + ${usage.costUsd}, input_tokens = input_tokens + ${usage.inputTokens}, output_tokens = output_tokens + ${usage.outputTokens}, model = coalesce(${usage.model}, model), updated_at = ${now}
    where org_id = ${tx.orgId} and id = ${searchId}`
  if (part) await tx.named('code_search.part_cost')`update code_search_parts set cost_usd = cost_usd + ${usage.costUsd} where org_id = ${tx.orgId} and search_id = ${searchId} and step = ${part.step} and n = ${part.n}`
}

// ── settings ────────────────────────────────────────────────────────────────

export interface SettingsRow {
  repositoryId: string
  search: CodeSearchKind
  atNight: boolean
  eachMonth: boolean
  beforeVersion: boolean
  versionBranches: string
  timeZone: string
  limitUsd: number
  nightLimitUsd: number
  notes: string | null
  nextAt: Date | null
  versionDueAt: Date | null
  versionDueBranch: string | null
  version: number
  changedAt: Date
}

export async function settingsOf(tx: OrgTx, repositoryId: string, search: CodeSearchKind, opts: { lock?: boolean } = {}): Promise<SettingsRow | null> {
  const [row] = await tx.named('code_search.settings')<SettingsRow>`
    select repository_id as "repositoryId", search, at_night as "atNight", each_month as "eachMonth", before_version as "beforeVersion", version_branches as "versionBranches", time_zone as "timeZone", limit_usd::float8 as "limitUsd",
      night_limit_usd::float8 as "nightLimitUsd", notes, next_at as "nextAt", version_due_at as "versionDueAt", version_due_branch as "versionDueBranch", version, changed_at as "changedAt"
    from code_search_settings where org_id = ${tx.orgId} and repository_id = ${repositoryId} and search = ${search} ${opts.lock ? tx.fragment`for update` : tx.fragment``}`
  return row ?? null
}

// ── jobs ────────────────────────────────────────────────────────────────────

/** Jobs are put in only in the transaction of what they follow from, so this queue never connects itself. */
const IN_TX = createJobQueue(
  new Proxy({} as Db, {
    get() {
      throw new Error('the jobs of a search are put in with the change that they follow from')
    },
  }),
)

/** Somebody works on the search from `at` on. The same `key` twice is one job. */
export async function enqueueRun(tx: OrgTx, searchId: string, key: string, at?: Date): Promise<void> {
  await IN_TX.enqueue({ kind: RUN_JOB, orgId: tx.orgId, payload: { searchId }, dedupeKey: `code_search:${searchId}:${key}`, maxAttempts: RUN_MAX_ATTEMPTS, ...(at ? { runAt: at } : {}) }, tx)
}
