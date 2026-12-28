/**
 * The repositories a project's agent opens on demand (RPO-5.1, docs/cloud/code-index.md "Repositories opened on
 * demand"), as platform-api sees them: rows of PLT-07's `workspace_repositories` with `reading` true, whose clone the
 * agent workspace's runner makes when a chat or a job asks for one.
 *
 * - `openReading` asks the runner to open one for a session (`codeReading:open`), `readingOf` how far that is;
 * - `freshReadingRows` asks how far all of them are (`codeReading:status`) while the workspace runs;
 * - `searchReading` finds words in the indexes of the main ones and of these, open or not (`codeReading:search`, RPO-5.2).
 *
 * The first two keep what the runner said on the rows (`reading_state`, `keptReading`: known states, counts and codes only, never
 * the runner's own words), which is what a stopped workspace still answers. The runner is called as the `specs-agent`
 * service, never inside a transaction, and never wakes a stopped workspace.
 */
import type { Db, OrgTx } from '@nexgile/db'
import { CODE_REPOSITORY_ERRORS, type CodeRepositoryError, type CodeRepositoryStep } from '@nexgile/platform-client'
import type { PlatformCallActingFor } from '@nexgile/platform-client/internal'
import {
  CODE_READING_LIMITS,
  CODE_READING_SEARCH_ERROR_MESSAGES,
  type CodeReadingOpened,
  type CodeReadingRepository,
  type CodeReadingSearched,
  type CodeReadingSearchHit,
  type CodeReadingSearchRequest,
  type CodeReadingSearchResult,
  type CodeReadingState,
  type CodeReadingStatus,
} from '@nexgile/shared/protocol'
import { RunnerCallError, type RunnerCallDeps, type RunnerCallTarget } from '../modules/runners/call-runner.ts'
import { lockRepositoryRows } from '../modules/runners/store.ts'
import type { Logger } from '../observability/logger.ts'
import { forgetRunnerWorkspace, runnerWorkspaceId } from '../specs/agent-jobs/runner-workspace.ts'

const SERVICE = 'specs-agent'
/** Opening and its state answer at once: the clone runs behind them. */
const CALL_TIMEOUT_MS = 5_000

const STATES: ReadonlySet<string> = new Set<CodeReadingState>(['on_demand', 'kept', 'waiting', 'cloning', 'indexing', 'open', 'failed'])
const ERRORS: ReadonlySet<string> = new Set(CODE_REPOSITORY_ERRORS)
const COMMIT = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/
/** A whole commit id, or null. */
export const commitOf = (v: unknown): string | null => (typeof v === 'string' && COMMIT.test(v) ? v : null)

/** What platform-api keeps of the runner's answer about one repository. */
export interface KeptReading {
  state: CodeReadingState
  percent: number | null
  /** How long the opening has run, or took. */
  ms: number | null
  commit: string | null
  files: number | null
  /** RPO-6: the files its index would hold with room for all; only when it holds fewer. */
  filesTotal?: number
  bytes: number | null
  error: CodeRepositoryError | null
}

export const count = (v: unknown, max = Number.MAX_SAFE_INTEGER): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.min(Math.round(v), max) : null)

/** The runner's (or a row's) words about a repository, with only what they can be; null when there is no known state. */
export function keptReading(raw: unknown): KeptReading | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Partial<Record<keyof CodeReadingRepository, unknown>>
  if (typeof r.state !== 'string' || !STATES.has(r.state)) return null
  const total = count(r.filesTotal)
  const code = r.error && typeof r.error === 'object' ? (r.error as { code?: unknown }).code : r.error
  return {
    state: r.state as CodeReadingState,
    percent: count(r.percent, 100),
    ms: count(r.ms),
    commit: commitOf(r.commit),
    files: count(r.files),
    ...(total !== null ? { filesTotal: total } : {}),
    bytes: count(r.bytes),
    error: r.state === 'failed' ? (typeof code === 'string' && ERRORS.has(code) ? (code as CodeRepositoryError) : 'git_error') : null,
  }
}

/** Where an opening is, or null when none runs. */
export const openingStep = (state: CodeReadingState): CodeRepositoryStep | null => (state === 'waiting' || state === 'cloning' || state === 'indexing' ? state : null)

/** A repository a workspace opens on demand. */
export interface ReadingRow {
  repositoryId: string
  fullName: string
  removed: boolean
  /** The runner's last answer; null before the first one. */
  reading: KeptReading | null
}

/** What nobody reads any more once the workspace stopped: an opening is over, an open one is a clone that was kept. */
export function whenStopped(kept: KeptReading | null): KeptReading | null {
  if (!kept || kept.state === 'on_demand' || kept.state === 'kept' || kept.state === 'failed') return kept
  return { ...kept, state: kept.commit ? 'kept' : 'on_demand', percent: null }
}

/** The repositories the workspace opens on demand, by name (removed ones too). */
export async function readingRows(tx: OrgTx, workspaceId: string): Promise<ReadingRow[]> {
  const rows = await tx.named('code_reading.rows')<{ repositoryId: string; fullName: string; removed: boolean; state: unknown }>`
    select wr.repository_id as "repositoryId", r.full_name as "fullName", r.removed_at is not null as removed, wr.reading_state as state
    from workspace_repositories wr join repositories r on r.id = wr.repository_id and r.org_id = wr.org_id
    where wr.org_id = ${tx.orgId} and wr.workspace_id = ${workspaceId} and wr.reading order by lower(r.full_name), r.id`
  return rows.map(({ state, ...r }) => ({ ...r, reading: keptReading(state) }))
}

/** Keeps the runner's answer about one repository on its row (when it changed). */
async function keepReading(tx: OrgTx, workspaceId: string, repositoryId: string, kept: KeptReading): Promise<void> {
  await tx.named('code_reading.keep')`
    update workspace_repositories set reading_state = ${JSON.stringify(kept)}::text::jsonb
    where org_id = ${tx.orgId} and workspace_id = ${workspaceId} and repository_id = ${repositoryId} and reading
      and reading_state is distinct from ${JSON.stringify(kept)}::text::jsonb`
}

export interface ReadingEnv {
  db: Db
  runnerCalls: Pick<RunnerCallDeps, 'callRunner'>
}

/** Calls a channel about code the workspace reads; a runner that no longer knows the kept workspace id is asked again once. */
export async function callReading<T>(env: Pick<ReadingEnv, 'runnerCalls'>, target: RunnerCallTarget, channel: `codeReading:${'open' | 'status' | 'search' | 'again'}` | `codeRelease:${'open' | 'status' | 'search' | 'compare'}`, args: unknown, actingFor: PlatformCallActingFor, timeoutMs = CALL_TIMEOUT_MS): Promise<T> {
  const call = async () => {
    const ws = await runnerWorkspaceId(env.runnerCalls, target, { service: SERVICE, actingFor, wake: false, timeoutMs: CALL_TIMEOUT_MS })
    return env.runnerCalls.callRunner<T>(target, channel, [ws.id, args], { service: SERVICE, actingFor, wake: false, timeoutMs })
  }
  try {
    return await call()
  } catch (err) {
    if (err instanceof RunnerCallError && err.reason === 'runner_error' && /unknown_workspace|workspace not found/i.test(`${err.detail ?? ''} ${err.message}`)) {
      forgetRunnerWorkspace(target.workspaceId)
      return call()
    }
    throw err
  }
}

export interface OpenedReading {
  reading: KeptReading
  /** The repository the runner closed for the session to make room. */
  closed: string | null
}

/**
 * Asks the runner to open `repositoryId` for `session` (`chat:<id>`), or how far its opening is; asking again for one
 * that is open changes nothing. Throws `RunnerCallError` when the runner cannot be asked.
 */
export async function openReading(env: ReadingEnv, input: { orgId: string; workspaceId: string; userId: string; repositoryId: string; session: string }): Promise<OpenedReading> {
  const answer = await callReading<CodeReadingOpened>(
    env,
    { orgId: input.orgId, workspaceId: input.workspaceId },
    'codeReading:open',
    { repositoryId: input.repositoryId, session: input.session },
    { userId: input.userId },
  )
  const reading = keptReading(answer?.repository)
  if (!reading) throw new RunnerCallError('runner_error', 'The runner said nothing about the repository', 'invalid_answer')
  await env.db.withOrg(input.orgId, (tx) => keepReading(tx, input.workspaceId, input.repositoryId, reading), { userId: input.userId, name: 'code_reading.keep' })
  return { reading, closed: typeof answer.closed === 'string' && answer.closed ? answer.closed.slice(0, 512) : null }
}

/** How far the opening of `repositoryId` is (null: the runner does not have it). Unlike `openReading`, it never starts a failed one again. */
export async function readingOf(env: ReadingEnv, input: { orgId: string; workspaceId: string; userId: string; repositoryId: string; session: string }): Promise<KeptReading | null> {
  const answer = await callReading<CodeReadingStatus>(env, { orgId: input.orgId, workspaceId: input.workspaceId }, 'codeReading:status', { session: input.session }, { userId: input.userId })
  const found = (Array.isArray(answer?.repositories) ? answer.repositories : []).find((r) => String(r?.repositoryId).toLowerCase() === input.repositoryId.toLowerCase())
  const reading = keptReading(found)
  if (reading) await env.db.withOrg(input.orgId, (tx) => keepReading(tx, input.workspaceId, input.repositoryId, reading), { userId: input.userId, name: 'code_reading.keep' })
  return reading
}

/**
 * `seen` (the workspace's rows and whether it runs, read by the caller with its own access check) as fresh as the
 * runner can say; what was kept, with `cached`, when it does not run or does not answer in 5 s.
 */
export async function freshReadingRows(
  env: ReadingEnv,
  log: Pick<Logger, 'info'>,
  target: { orgId: string; workspaceId: string; userId: string },
  seen: { running: boolean; rows: ReadingRow[] },
): Promise<{ rows: ReadingRow[]; cached: boolean }> {
  if (!seen.running) return { rows: seen.rows.map((r) => ({ ...r, reading: whenStopped(r.reading) })), cached: true }
  if (seen.rows.length === 0) return { rows: [], cached: false }
  let answer: CodeReadingStatus
  try {
    answer = await callReading<CodeReadingStatus>(env, { orgId: target.orgId, workspaceId: target.workspaceId }, 'codeReading:status', {}, { userId: target.userId })
  } catch (err) {
    if (!(err instanceof RunnerCallError)) throw err
    log.info('The runner did not answer the status of its repositories opened on demand: the kept one is answered', { event: 'code_reading.status_cached', reason: err.reason })
    return { rows: seen.rows, cached: true }
  }
  const byId = new Map((Array.isArray(answer?.repositories) ? answer.repositories : []).map((r) => [String(r?.repositoryId).toLowerCase(), keptReading(r)]))
  const rows = seen.rows.map((r) => ({ ...r, reading: byId.get(r.repositoryId.toLowerCase()) ?? r.reading }))
  const said = rows.filter((r, i) => r.reading && r.reading !== seen.rows[i]!.reading)
  await env.db.withOrg(
    target.orgId,
    async (tx) => {
      if (said.length > 0) await lockRepositoryRows(tx, target.workspaceId)
      for (const r of said) await keepReading(tx, target.workspaceId, r.repositoryId, r.reading!)
    },
    { userId: target.userId, name: 'code_reading.status_keep' },
  )
  return { rows, cached: false }
}

/** What the runner said of one repository of a search, with only what it can be. */
export interface SearchedRepository {
  state: CodeReadingSearched['state']
  open: boolean
  commit: string | null
  indexedAt: Date | null
  /** Its index has no room for all of its files. */
  partly: boolean
  /** With `not_searched`: a fixed sentence. */
  reason: string | null
}

export interface SearchedCode {
  words: number
  hits: CodeReadingSearchHit[]
  /** By repository id in lower case; one the runner does not have (yet) is missing. */
  repositories: Map<string, SearchedRepository>
}

export const PATH_CHARS = 1_024
const SYMBOL_CHARS = 200
const TEXT_CHARS = 2_500

const line = (v: unknown): number => Math.max(1, count(v) ?? 1)

function searchedRepository(raw: Partial<Record<keyof CodeReadingSearched, unknown>>): SearchedRepository {
  const state = raw.state === 'searched' || raw.state === 'reading' ? raw.state : 'not_searched'
  const code = (raw.error as { code?: unknown } | undefined)?.code
  const at = count(raw.indexedAt)
  return {
    state,
    open: raw.open === true,
    commit: commitOf(raw.commit),
    indexedAt: at === null ? null : new Date(at),
    partly: raw.partly === true,
    reason: state === 'not_searched' ? (typeof code === 'string' && Object.hasOwn(CODE_READING_SEARCH_ERROR_MESSAGES, code) ? CODE_READING_SEARCH_ERROR_MESSAGES[code as keyof typeof CODE_READING_SEARCH_ERROR_MESSAGES] : CODE_READING_SEARCH_ERROR_MESSAGES.no_index) : null,
  }
}

/**
 * RPO-5.2: the passages with `query`'s words in the indexes of `repositoryIds`, which the caller checked the person may
 * read. The call lasts up to `waitMs` longer while the runner reads repositories for the first time. Throws
 * `RunnerCallError` when the runner cannot be asked.
 */
export async function searchReading(env: Pick<ReadingEnv, 'runnerCalls'>, input: { orgId: string; workspaceId: string; userId: string; repositoryIds: readonly string[]; query: string; session: string; waitMs: number }): Promise<SearchedCode> {
  const request: CodeReadingSearchRequest = { query: input.query, repositoryIds: [...input.repositoryIds], session: input.session, waitMs: input.waitMs }
  // the wait, the search before it and the one after it, and the way there and back
  const timeoutMs = input.waitMs + CODE_READING_LIMITS.searchMs * 1.5 + 1_000
  const answer = await callReading<CodeReadingSearchResult>(env, { orgId: input.orgId, workspaceId: input.workspaceId }, 'codeReading:search', request, { userId: input.userId }, timeoutMs)
  const asked = new Map(input.repositoryIds.map((id) => [id.toLowerCase(), id]))
  const repositories = new Map<string, SearchedRepository>()
  for (const r of Array.isArray(answer?.repositories) ? answer.repositories : []) {
    const id = String(r?.repositoryId).toLowerCase()
    if (asked.has(id)) repositories.set(id, searchedRepository(r))
  }
  return { words: count(answer?.words) ?? 0, hits: searchHits(answer?.hits, (id) => asked.get(id)), repositories }
}

/** The runner's passages, with only what they can be; `known` gives the id of a repository that was asked about (from its lower case). */
export function searchHits(raw: unknown, known: (id: string) => string | undefined): CodeReadingSearchHit[] {
  const hits: CodeReadingSearchHit[] = []
  for (const h of (Array.isArray(raw) ? raw : []) as Array<Partial<Record<keyof CodeReadingSearchHit, unknown>> | null>) {
    const id = known(String(h?.repositoryId).toLowerCase())
    if (!h || id === undefined || typeof h.path !== 'string' || !h.path || h.path.length > PATH_CHARS || hits.length >= CODE_READING_LIMITS.searchHits) continue
    hits.push({
      repositoryId: id,
      path: h.path,
      startLine: line(h.startLine),
      endLine: line(h.endLine),
      line: line(h.line),
      symbols: (Array.isArray(h.symbols) ? h.symbols : []).filter((s) => typeof s === 'string').slice(0, 5).map((s) => s.slice(0, SYMBOL_CHARS)),
      matched: count(h.matched) ?? 0,
      text: typeof h.text === 'string' && h.text ? h.text.slice(0, TEXT_CHARS) : null,
    })
  }
  return hits
}
