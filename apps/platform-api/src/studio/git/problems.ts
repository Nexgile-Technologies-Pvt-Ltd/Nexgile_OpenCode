/** Why a project and its folder are not in step (STU-11): from what the host answered, or from what saving a version refused. */
import { wholeText } from '@nexgile/db'
import type { StudioFileProblem, StudioGitProblemCode, StudioSaveConflict } from '@nexgile/platform-client'
import { STUDIO_GIT_LIMITS as L } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { GitHubAuthError, GitHubError } from '../../modules/git/github/client.ts'
import { HostRequestError, HostScopeError } from '../../specs/repo-sync/host-error-types.ts'
import { hostFailureOf } from '../../specs/repo-sync/host-errors.ts'
import { protectedOf } from '../branches/check.ts'
import { lockedOf } from '../locks/check.ts'
import type { Problem } from './links.ts'

export type ProblemFacts = Pick<Problem, 'code'> & Partial<Omit<Problem, 'since' | 'code' | 'retryAt'>> & { retryAt?: Date }

/** Thrown where the job cannot go on until somebody does something. What it reached so far is kept. */
export class OutOfStep extends Error {
  override readonly name = 'OutOfStep'
  constructor(readonly facts: ProblemFacts) {
    super(facts.code)
  }
}

const said = (message: string): string => wholeText(message.replace(/\p{Cc}+/gu, ' ').trim().slice(0, 300))
/** The words with which hosts refuse a push to a branch that takes changes from pull requests only. */
const PROTECTED = /protected|not allowed to push|pull request|merge request|TF402455|policies|rule violations/i

/** `writing`: the call would have put a commit on a branch. Null for what is no answer of a host: a mistake of ours. */
export function problemOfHost(err: unknown, writing: boolean): ProblemFacts | null {
  if (err instanceof OutOfStep) return err.facts
  // the App is not set up on this service
  if (err instanceof ApiError && err.code === 'unavailable' && (err.details as { reason?: string } | undefined)?.reason === 'github_app_not_configured') return { code: 'no_access', said: said(err.message) }
  const failure = hostFailureOf(err)
  if (!failure) return null
  const words = said((err as Error).message)
  if (failure.kind === 'rate_limited') return { code: 'rate_limited', retryAt: new Date(failure.retryAt) }
  if (failure.kind === 'gone') return { code: 'repository_gone', said: words }
  if (failure.kind === 'access' || failure.kind === 'suspended' || failure.kind === 'removed') return { code: 'no_access', said: words }
  if (err instanceof GitHubAuthError && err.status === 401) return { code: 'no_access', said: words }
  const refused = failure.kind === 'scope' || err instanceof GitHubAuthError || (err instanceof GitHubError && err.status === 403)
  if (refused) return { code: writing && PROTECTED.test(words) && !(err instanceof HostScopeError) ? 'branch_protected' : 'no_right', said: words }
  if (failure.kind === 'unavailable' && !failure.retry && failure.status !== null && failure.status < 500) {
    if (writing && PROTECTED.test(words)) return { code: 'branch_protected', said: words }
    if (err instanceof HostRequestError || err instanceof GitHubError) return { code: 'refused', said: words }
  }
  return { code: 'not_answering', said: words }
}

/** Problems that the job tries again by itself. */
export const PASSING: ReadonlySet<StudioGitProblemCode> = new Set(['not_answering', 'rate_limited', 'main_first'])

/** What `saveVersion` refused, for a change that came from Git. Null for any other error. */
export function problemOfSave(err: unknown): ProblemFacts | null {
  if (!(err instanceof ApiError)) return null
  const details = (err.details ?? {}) as Record<string, unknown>
  if (err.code === 'validation_failed' && details.reason === 'files') {
    const files = details.files as StudioFileProblem[]
    return { code: 'not_readable', files: files.slice(0, L.names).map(({ file, line, message }) => ({ path: file, ...(line !== undefined && { line }), message: message.slice(0, 1000) })), total: Number(details.total ?? files.length) }
  }
  if (err.code === 'conflict' && details.reason === 'same_place_changed') {
    const { conflicts, total, currentVersion } = details as unknown as StudioSaveConflict
    return { code: 'both_changed', version: currentVersion, conflicts: conflicts.slice(0, L.names), total }
  }
  const locked = lockedOf(err)
  // the commit waits: whoever unlocks asks for another look, and a lock with an end has it looked at then
  if (locked) return { code: 'locked', files: locked.files.map((path) => ({ path })), total: locked.total, ...(locked.lock.until !== null && { retryAt: new Date(locked.lock.until) }) }
  // it waits for somebody who may release the project: they take it in, or put the files of the branch over it
  if (protectedOf(err)) return { code: 'protected_here' }
  if (err.code === 'limit_reached') return { code: 'limit', said: said(err.message) }
  return null
}
