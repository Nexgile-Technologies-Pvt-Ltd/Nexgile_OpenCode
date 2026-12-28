/** DFT-1: what the code of the differences needs from the process. */
import type { Db } from '@nexgile/db'
import type { AppDeps } from '../../http/deps.ts'
import { createSpecsNotifier, type SpecsNotifier } from '../../notifications/producers.ts'
import type { Logger } from '../../observability/logger.ts'
import type { SpecsEventContext } from '../../specs/activity.ts'
import { deputiesAt, type DeputiesAt } from '../../specs/deputies/store.ts'
import { codeCheckEnv } from '../../specs/rule-evidence/env.ts'
import type { CodeCheckEnv } from '../../specs/rule-evidence/check.ts'
import { readPullRequest, urgentFixHost, type HostPullRequest, type HostRefusal, type HostRepository } from '../../specs/urgent-fixes/host.ts'

/** The kill switch. While it is off nothing is recorded, followed or told, and the routes answer 403 `feature_disabled`; nothing is deleted. */
export const DIFFERENCES_FLAG = 'specs.drift_differences'

export interface DifferencesEnv {
  db: Db
  now: () => number
  logger: Logger
  events: SpecsEventContext
  notifier: SpecsNotifier
  /** `specs.drift_differences` for the organisation. */
  enabled: (orgId: string) => boolean
  /** The moment at which somebody's deputies count, null while they are switched off (SGN-8). */
  deputies: (orgId: string, at: number) => DeputiesAt
  /** The Git host of a connected repository, with contents read. */
  host: CodeCheckEnv['host']
  /** What a repository's `.nexgileignore` keeps from the agent; nothing when not given (tests). */
  hidden?: CodeCheckEnv['hidden']
  /** DFT-2: a pull request as its host has it now; without it no pull request is read (the co-editing service). */
  pullRequest?: (orgId: string, repo: HostRepository, number: number) => Promise<HostPullRequest | HostRefusal>
  /** Waits before a host is asked again; `Bun.sleep` when not given. */
  wait?: (ms: number) => Promise<void>
}

export function differencesEnv(deps: AppDeps): DifferencesEnv {
  const code = codeCheckEnv(deps)
  const host = urgentFixHost(deps)
  return {
    db: deps.db,
    now: deps.now,
    logger: deps.logger,
    events: { audit: deps.auditSink, onActivityJob: (subscriber) => deps.metrics.specsActivityJobsEnqueued.inc({ subscriber }) },
    notifier: createSpecsNotifier(deps.notifier),
    enabled: (orgId) => deps.flags.isEnabled(DIFFERENCES_FLAG, { orgId }),
    deputies: (orgId, at) => deputiesAt({ now: () => at, flagEnabled: (key, ctx) => deps.flags.isEnabled(key, ctx) }, orgId),
    host: code.host,
    hidden: code.hidden,
    pullRequest: (orgId, repo, number) => readPullRequest(host, orgId, repo, number),
  }
}
