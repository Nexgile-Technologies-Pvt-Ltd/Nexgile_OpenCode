/**
 * PR watcher tool callbacks — backend implementation of the agent-facing PR tools (pr_status,
 * pr_bind, pr_unbind, pr_set_auto_merge, failed_checks, review_comments, answer_review). SessionManager wires one instance per session, bound to the
 * invoking session, into the session-scoped tool callback registry.
 *
 * All orchestration (verify-before-persist, aggregate, auto-merge, cross-session cache) lives in the
 * shared ops (`./operations`), the SAME code the prWatch RPC handlers use — the two paths cannot
 * drift. bind / unbind / set-auto-merge always act on the invoking session; status can read another
 * session's persisted PRs without a live fetch.
 */

import type { PrWatchToolCallbacks } from '@nexgile/session-tools-core'
import { prRepoOf } from '@nexgile/shared/threads/pull-requests'
import type { ISessionManager } from '../handlers/session-manager-interface'
import type { PrWatchRegistry } from '../services/pr-watch/registry'
import type { AutoFixMonitor } from './auto-fix'
import { hasExtraRemoteHosts } from '../services/pr-watch/remote-url'
import { failedChecksAnswer, type OwnRequest } from '../threads/failed-checks'
import { defaultThreadGitHost, type ThreadGitHost } from '../threads/git-host'
import { putOpenedUnderTemplate } from '../threads/pr-template'
import { answerReviews, reviewCommentsAnswer } from '../threads/request-reviews'
import { createPrWatchOps } from './operations'

export interface PrWatchToolCallbacksDeps {
  /** The invoking session; bind / unbind / auto-merge act on it, status defaults to it. */
  sessionId: string
  sessionManager: ISessionManager
  /** The live registry (recreated on handler re-registration), resolved at call time. */
  getRegistry: () => PrWatchRegistry | null
  /** The live auto-fix monitor, re-synced when an unbind drops a PR's auto-fix. */
  getAutoFixMonitor?: () => AutoFixMonitor | null
  /** PRQ-8: where the jobs and logs of the session's pull requests are read; by default as a project's threads read theirs. */
  gitHost?: ThreadGitHost
}

export function buildPrWatchToolCallbacks(deps: PrWatchToolCallbacksDeps): PrWatchToolCallbacks {
  const gitHost = deps.gitHost ?? defaultThreadGitHost()

  function ops() {
    const registry = deps.getRegistry()
    if (!registry) throw new Error('PR watcher is not running on this server.')
    return createPrWatchOps(registry, deps.sessionManager, {
      onMonitorsChanged: sessionId => void deps.getAutoFixMonitor?.()?.sync(sessionId),
    })
  }

  const workingDirectory = () => deps.sessionManager.getSessionWorkingDirectory(deps.sessionId) ?? deps.sessionManager.getSessionSnapshot(deps.sessionId)?.workingDirectory

  const ownRequests = async (): Promise<OwnRequest[]> => {
    const { prs, reason } = await ops().status(deps.sessionId, { forceFetch: true })
    const cwd = workingDirectory()
    if (reason && prs.length === 0) throw new Error(`The pull requests of this session cannot be read: ${reason}.`)
    return cwd ? prs.map(({ number, url }) => ({ cwd, pr: { number, url, repo: prRepoOf(url) ?? '' } })) : []
  }

  return {
    async status(input) {
      const target = input.sessionId ?? deps.sessionId
      // Only the invoking session fetches live; another session is cache-only (R3).
      return ops().status(target, { forceFetch: target === deps.sessionId })
    },
    async bind(input) {
      const bound = await ops().bind(deps.sessionId, input.ref, { skipBranchPr: input.skipBranchPr })
      const cwd = input.opened ? workingDirectory() : undefined
      const template = cwd && (await putOpenedUnderTemplate(gitHost, cwd, input.ref).catch(() => undefined))
      return template ? { ...bound, underTemplate: template } : bound
    },
    async unbind(input) {
      return ops().unbind(deps.sessionId, input.ref)
    },
    async setAutoMerge(input) {
      return ops().setAutoMerge(deps.sessionId, input.ref, input.enabled, input.method)
    },
    async failedChecks(input) {
      return { message: await failedChecksAnswer(gitHost, await ownRequests(), input) }
    },
    reviews: {
      isHere: hasExtraRemoteHosts,
      async comments(input) {
        return { message: await reviewCommentsAnswer(gitHost, await ownRequests(), input) }
      },
      async answer(input) {
        return answerReviews(gitHost, await ownRequests(), input)
      },
    },
  }
}
