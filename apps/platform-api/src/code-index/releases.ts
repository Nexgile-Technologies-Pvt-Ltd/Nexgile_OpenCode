/**
 * The code of a project's releases (RPO-10, docs/cloud/code-index.md "The code of a release"), as platform-api asks the
 * agent workspace's runner for it: `openRelease` and `releaseState` (`codeRelease:open`, `status`), `searchRelease`
 * (`codeRelease:search`) and `compareReleases` (`codeRelease:compare`).
 *
 * As with the repositories opened on demand (reading.ts): the runner is called as the `specs-agent` service, never inside
 * a transaction, and never wakes a stopped workspace. Its answers are taken field by field, with only what they can be.
 * Nothing is kept here: an answer's note says what it read (specs/agent-chat/code-read.ts).
 */
import { CODE_RELEASE_ERRORS, type CodeReleaseError } from '@nexgile/platform-client'
import {
  CODE_READING_LIMITS,
  CODE_RELEASE_LIMITS,
  type CodeReadingSearchHit,
  type CodeReleaseArea,
  type CodeReleaseChange,
  type CodeReleaseChangedFile,
  type CodeReleaseCompareRequest,
  type CodeReleaseCompareResult,
  type CodeReleaseOpened,
  type CodeReleaseReading,
  type CodeReleaseRef,
  type CodeReleaseSearchResult,
  type CodeReleaseStatus,
} from '@nexgile/shared/protocol'
import { RunnerCallError } from '../modules/runners/call-runner.ts'
import { callReading, commitOf, count, keptReading, PATH_CHARS, searchHits, type KeptReading, type ReadingEnv } from './reading.ts'

const COMPARE_TIMEOUT_MS = 15_000
/** Folders of a comparison that are kept of the runner's answer. */
const AREAS_MAX = 200

type Env = Pick<ReadingEnv, 'runnerCalls'>

export interface ReleaseAt {
  orgId: string
  workspaceId: string
  userId: string
  repositoryId: string
  ref: CodeReleaseRef
  /** `chat:<id>`. */
  session: string
}

/** What platform-api takes of the runner's answer about a release. */
export interface KeptRelease extends Omit<KeptReading, 'error'> {
  error: CodeReleaseError | null
}

function keptRelease(raw: CodeReleaseReading | undefined): KeptRelease | null {
  const kept = keptReading(raw)
  if (!kept) return null
  const code = raw?.error?.code as string | undefined
  return { ...kept, error: kept.state === 'failed' ? (CODE_RELEASE_ERRORS.find((e) => e === code) ?? 'git_error') : null }
}

const sameRef = (a: CodeReleaseRef | undefined, b: CodeReleaseRef) => a?.type === b.type && a.name === b.name

const target = (at: ReleaseAt) => ({ orgId: at.orgId, workspaceId: at.workspaceId })

/** Asks the runner to check the release out for `session`, or how far that is. Throws `RunnerCallError` when it cannot be asked. */
export async function openRelease(env: Env, at: ReleaseAt): Promise<{ release: KeptRelease; closed: string | null }> {
  const answer = await callReading<CodeReleaseOpened>(env, target(at), 'codeRelease:open', { repositoryId: at.repositoryId, ref: at.ref, session: at.session }, { userId: at.userId })
  const release = keptRelease(answer?.release)
  if (!release) throw new RunnerCallError('runner_error', 'The runner said nothing about the release', 'invalid_answer')
  return { release, closed: typeof answer.closed === 'string' && answer.closed ? answer.closed.slice(0, 512) : null }
}

/** How far the release is (null: the runner does not have it). Unlike `openRelease`, it never starts a failed one again. */
export async function releaseState(env: Env, at: ReleaseAt): Promise<KeptRelease | null> {
  const answer = await callReading<CodeReleaseStatus>(env, target(at), 'codeRelease:status', { session: at.session }, { userId: at.userId })
  return keptRelease((Array.isArray(answer?.releases) ? answer.releases : []).find((r) => String(r?.repositoryId).toLowerCase() === at.repositoryId.toLowerCase() && sameRef(r?.ref, at.ref)))
}

export interface SearchedRelease {
  /** False: its index could not be searched. */
  searched: boolean
  hits: CodeReadingSearchHit[]
  partly: boolean
}

/** The passages with `query`'s words in a release that `session` has open. */
export async function searchRelease(env: Env, at: ReleaseAt, query: string): Promise<SearchedRelease> {
  const answer = await callReading<CodeReleaseSearchResult>(env, target(at), 'codeRelease:search', { repositoryId: at.repositoryId, ref: at.ref, session: at.session, query }, { userId: at.userId }, CODE_READING_LIMITS.searchMs + 1_000)
  if (answer?.state !== 'searched') return { searched: false, hits: [], partly: false }
  return { searched: true, hits: searchHits(answer.hits, (id) => (id === at.repositoryId.toLowerCase() ? at.repositoryId : undefined)), partly: answer.partly === true }
}

const CHANGES: readonly CodeReleaseChange[] = ['added', 'removed', 'changed', 'renamed']
const path = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= PATH_CHARS

const area = (raw: Partial<Record<keyof CodeReleaseArea, unknown>> | null | undefined): CodeReleaseArea => ({
  folder: path(raw?.folder) ? raw.folder : '',
  files: count(raw?.files) ?? 0,
  added: count(raw?.added) ?? 0,
  removed: count(raw?.removed) ?? 0,
  changed: count(raw?.changed) ?? 0,
  renamed: count(raw?.renamed) ?? 0,
})

/** What differs between two releases that `session` has open (`to` null: the default branch as the workspace reads it). */
export async function compareReleases(env: Env, at: Omit<ReleaseAt, 'ref'>, ask: Pick<CodeReleaseCompareRequest, 'from' | 'to' | 'ofDefault' | 'area' | 'paths'>): Promise<CodeReleaseCompareResult> {
  const request: CodeReleaseCompareRequest = { repositoryId: at.repositoryId, session: at.session, ...ask }
  const answer = await callReading<CodeReleaseCompareResult>(env, { orgId: at.orgId, workspaceId: at.workspaceId }, 'codeRelease:compare', request, { userId: at.userId }, COMPARE_TIMEOUT_MS)
  const list = <T>(v: T[] | undefined): T[] => (Array.isArray(v) ? v : [])
  return {
    state: answer?.state === 'compared' || answer?.state === 'not_open' || answer?.state === 'behind' ? answer.state : 'failed',
    from: commitOf(answer?.from),
    to: commitOf(answer?.to),
    files: list(answer?.files).flatMap((f): CodeReleaseChangedFile[] => (path(f?.path) && CHANGES.includes(f.change) ? [{ path: f.path, change: f.change, ...(path(f.was) ? { was: f.was } : {}), added: count(f.added), removed: count(f.removed) }] : [])).slice(0, CODE_RELEASE_LIMITS.comparedFiles),
    areas: list(answer?.areas).filter((a) => path(a?.folder)).slice(0, AREAS_MAX).map(area),
    total: area(answer?.total),
    hidden: count(answer?.hidden) ?? 0,
    differences: list(answer?.differences).flatMap((d) => (path(d?.path) && typeof d.text === 'string' ? [{ path: d.path, text: d.text.slice(0, CODE_RELEASE_LIMITS.differenceChars + 200), cut: d.cut === true }] : [])).slice(0, CODE_RELEASE_LIMITS.comparedPaths),
  }
}
