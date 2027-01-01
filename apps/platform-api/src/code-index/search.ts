/**
 * `searchCode` (SAG-07 step 6): code snippets from a workspace's index for platform features (SAG-01's design drafts;
 * SAG-08 and SAG-06 may call it). It answers `null`, and the caller goes on without snippets, when:
 *
 * - OPS-16's `specs.code_index` is off for the organisation (`disabled`);
 * - the workspace is not running (`asleep`): it is never woken for a search;
 * - the repository's index is not `ready` (`indexing`: its first build, a refresh or an error), read from the runner's
 *   status first, so a search never waits for a build;
 * - the runner does not answer, or refuses (`error`).
 *
 * Otherwise it calls `codebaseIndex:search` (at most 20 hits and 20,000 characters, by default 5 and 6,000) and returns
 * the hits; an empty list is `empty`. Every hit's text passes `redactSecretsInText` here too (the runner masks them
 * already): hits go into prompts, so to the organisation's model provider.
 *
 * `searchCodeAcross` asks the platform's own index for the repositories that this had no answer for, where there is one
 * (WIS-1, `hosted/search/for-projects.ts`).
 *
 * Logged `code_index.search` (result, hits, duration_ms; never the query or a path) and counted in
 * `code_index_search_total{result}` and `code_index_search_seconds`.
 */
import type { PlatformCallActingFor } from '@nexgile/platform-client/internal'
import type { CodebaseSearchHit } from '@nexgile/shared/codebase-index'
import { RULES_LANGUAGES, type RulesLanguage } from '@nexgile/shared/codebase-index/readers'
import { CODE_INDEX_LIMITS, type CodeIndexRepoStatus, type CodeIndexSearchResult } from '@nexgile/shared/protocol'
import { redactSecretsInText } from '@nexgile/shared/utils/redaction'
import { RunnerCallError } from '../modules/runners/call-runner.ts'
import { callCodeIndex, runnerRefusalOf, SEARCH_TIMEOUT_MS, STATUS_TIMEOUT_MS, type CodeIndexEnv } from './env.ts'
import { workspaceState } from './store.ts'

/** A hit as platform features use it (the shape of SAG-01's `SpecAgentJobPromptInput.codeSnippets`). */
export interface CodeSnippet {
  repository: string
  path: string
  startLine: number
  endLine: number
  text: string
  /** The other half of the passage's Oracle package (CIX-4), .NET page or code file (CIX-2), as `body hr/pay.pkb:1`. */
  related?: string[]
  /** The character set of a file that is not in UTF-8, as `Windows-1252` (CIX-9). */
  charset?: string
  /** The text says in words what the lines of a process or a decision table (`BPMN`, `DMN`: CIX-8), a load, a report or a notebook (`SSIS`, `SSRS`, `Jupyter`: CIX-10) hold. */
  inWords?: RulesLanguage
}

export type CodeSearchResult = 'hits' | 'empty' | 'asleep' | 'indexing' | 'disabled' | 'error'

export interface SearchCodeInput {
  orgId: string
  workspaceId: string
  /** `owner/name`, one of the workspace's repositories. */
  repository: string
  query: string
  maxHits?: number
  maxChars?: number
  /** Whom the runner call acts for (the person whose job asks); the automation `code-index` otherwise. */
  actingFor?: PlatformCallActingFor
}

export interface SearchCodeAcross extends Omit<SearchCodeInput, 'repository' | 'workspaceId'> {
  workspaceId: string | null
  /** The Specs project that asks; its repositories may be on the platform (WIS-1). */
  projectId?: string
  repositories: readonly string[]
  maxHits: number
  maxChars: number
}

const PATH_MAX = 1_024
/** Other halves of a hit's package that are kept (the runner names at most as many). */
const RELATED_MAX = 3

/** Searches the workspace's index of one repository; null when there is nothing to use (see the file's comment). */
export async function searchCode(env: CodeIndexEnv, input: SearchCodeInput): Promise<CodeSnippet[] | null> {
  const started = performance.now()
  const end = (result: CodeSearchResult, hits: CodeSnippet[] | null, extra: Record<string, unknown> = {}): CodeSnippet[] | null => {
    const seconds = (performance.now() - started) / 1000
    env.metrics.searches.inc({ result })
    env.metrics.searchSeconds.observe(undefined, seconds)
    env.logger.info('Code index search', {
      event: 'code_index.search',
      org_id: input.orgId,
      workspace_id: input.workspaceId,
      result,
      hits: hits?.length ?? 0,
      duration_ms: Math.round(seconds * 1000),
      ...extra,
    })
    return hits
  }
  if (!env.enabled(input.orgId)) return end('disabled', null)
  const query = input.query.trim().slice(0, CODE_INDEX_LIMITS.queryMaxChars)
  if (!query) return end('empty', [])
  const ws = await env.db.withOrg(input.orgId, (tx) => workspaceState(tx, input.workspaceId), { name: 'code_index.search_workspace' })
  if (!ws || ws.state !== 'running') return end('asleep', null)

  const target = { orgId: input.orgId, workspaceId: input.workspaceId }
  const opts = input.actingFor ? { actingFor: input.actingFor } : {}
  try {
    const statuses = await callCodeIndex<CodeIndexRepoStatus[]>(env, target, 'codebaseIndex:status', [], { timeoutMs: STATUS_TIMEOUT_MS, ...opts })
    const wanted = input.repository.toLowerCase()
    const repo = Array.isArray(statuses) ? statuses.find((s) => typeof s?.repository === 'string' && s.repository.toLowerCase() === wanted) : undefined
    if (!repo || repo.state !== 'ready' || !repo.commit) return end('indexing', null, { state: repo?.state ?? 'unknown' })
    const answer = await callCodeIndex<CodeIndexSearchResult>(
      env,
      target,
      'codebaseIndex:search',
      [
        {
          repository: repo.repository,
          query,
          maxHits: clamp(input.maxHits, CODE_INDEX_LIMITS.defaultMaxHits, CODE_INDEX_LIMITS.maxHits),
          maxChars: clamp(input.maxChars, CODE_INDEX_LIMITS.defaultMaxChars, CODE_INDEX_LIMITS.maxChars),
        },
      ],
      { timeoutMs: SEARCH_TIMEOUT_MS, ...opts },
    )
    const hits = snippetsOf(input.repository, answer)
    return end(hits.length > 0 ? 'hits' : 'empty', hits, answer?.stale ? { stale: true } : {})
  } catch (err) {
    if (!(err instanceof RunnerCallError)) throw err
    if (err.reason === 'workspace_unavailable') return end('asleep', null)
    return end('error', null, { reason: err.reason, code: runnerRefusalOf(err) })
  }
}

function clamp(value: number | undefined, fallback: number, max: number): number {
  if (value === undefined || !Number.isInteger(value)) return fallback
  return Math.min(Math.max(value, 1), max)
}

/** The hits of a runner answer as snippets, each text masked again; malformed hits are dropped. */
export function snippetsOf(repository: string, answer: Partial<CodeIndexSearchResult> | null | undefined): CodeSnippet[] {
  const out: CodeSnippet[] = []
  for (const h of Array.isArray(answer?.hits) ? answer.hits : []) {
    if (!h || typeof h.path !== 'string' || !h.path || h.path.length > PATH_MAX || typeof h.text !== 'string') continue
    if (!Number.isInteger(h.startLine) || !Number.isInteger(h.endLine) || h.startLine < 1 || h.endLine < h.startLine) continue
    const related = relatedOf(h.related)
    out.push({ repository, path: h.path, startLine: h.startLine, endLine: h.endLine, text: redactSecretsInText(h.text), ...(related.length > 0 ? { related } : {}), ...(typeof h.charset === 'string' && CHARSET_NAME.test(h.charset) ? { charset: h.charset } : {}), ...(isRulesLanguage(h.inWords) ? { inWords: h.inWords } : {}) })
  }
  return out
}

/** What a runner may say of a file's character set: the names of `charsetLabel`, and those of later ones. */
const CHARSET_NAME = /^[A-Za-z0-9][A-Za-z0-9 .()-]{0,39}$/
/** CIX-8: what a runner may say that it shows in words. */
const isRulesLanguage = (value: unknown): value is RulesLanguage => (RULES_LANGUAGES as readonly unknown[]).includes(value)
const HALF_WORDS = new Map([['body', 'body'], ['spec', 'specification'], ['page', 'page'], ['code', 'code file']])

/** The other halves a hit names; malformed ones are dropped. */
function relatedOf(raw: unknown): string[] {
  const out: string[] = []
  for (const r of Array.isArray(raw) ? raw.slice(0, RELATED_MAX) : []) {
    if (!r || typeof r.path !== 'string' || !r.path || r.path.length > PATH_MAX || !Number.isInteger(r.line) || r.line < 1) continue
    const half = typeof r.half === 'string' ? HALF_WORDS.get(r.half) : undefined
    if (half) out.push(`${half} ${r.path}:${r.line}`)
  }
  return out
}

/**
 * Searches several repositories of one workspace and keeps the best hits in all: at most `maxHits` and `maxChars`
 * characters of text (SAG-01: 5 and 6,000), in the order of each repository's hits, repositories taken in turn. Null
 * when every repository answered null (nothing to use), so the caller can tell "no index" from "no hit". `elsewhere`
 * answers for the repositories that the workspace does not, or for all without one (`workspaceId` null).
 */
export async function searchCodeAcross(env: CodeIndexEnv, input: SearchCodeAcross, elsewhere?: (repositories: string[]) => Promise<ReadonlyMap<string, readonly CodebaseSearchHit[]>>): Promise<CodeSnippet[] | null> {
  const { workspaceId, repositories, ...asked } = input
  const lists = new Map<string, CodeSnippet[]>()
  if (workspaceId !== null) {
    for (const repository of repositories) {
      const hits = await searchCode(env, { ...asked, workspaceId, repository })
      if (hits) lists.set(repository, hits)
    }
  }
  const left = repositories.filter((repository) => !lists.has(repository))
  if (left.length > 0 && elsewhere && env.enabled(input.orgId) && input.query.trim()) {
    for (const [repository, hits] of await elsewhere(left)) lists.set(repository, snippetsOf(repository, { hits: [...hits] }))
  }
  return lists.size > 0 ? mergeSnippets(repositories.flatMap((r) => (lists.has(r) ? [lists.get(r)!] : [])), input.maxHits, input.maxChars) : null
}

/**
 * The hits of several repositories in turn (the first hit of each, then the second...), at most `maxHits`, a hit left
 * out once its text would take the total past `maxChars` (a shorter later hit may still fit).
 */
export function mergeSnippets(lists: readonly (readonly CodeSnippet[])[], maxHits: number, maxChars: number): CodeSnippet[] {
  const out: CodeSnippet[] = []
  let chars = 0
  const longest = Math.max(0, ...lists.map((l) => l.length))
  for (let i = 0; i < longest && out.length < maxHits; i++) {
    for (const list of lists) {
      const hit = list[i]
      if (!hit || out.length >= maxHits || chars + hit.text.length > maxChars) continue
      out.push(hit)
      chars += hit.text.length
    }
  }
  return out
}
