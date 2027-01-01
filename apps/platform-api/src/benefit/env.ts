/** What the numbers of Settings, Benefit need of the running service (CTL-11, docs/cloud/benefit.md). */
import { createJobQueue, type Db, type JobQueue } from '@nexgile/db'
import type { AppDeps } from '../http/deps.ts'
import { botLoginOf } from '../modules/git/github/bot.ts'
import { PULL_REQUEST_PROVIDERS, requestsHost, type RequestsOfHost, type RequestsPlace } from '../pull-requests/hosts/index.ts'
import { hostOn } from '../specs/repo-sync/hosts.ts'

export const BENEFIT_FLAG = 'cloud.adoption_numbers'

export interface BenefitEnv {
  db: Db
  now: () => number
  log: Pick<AppDeps['logger'], 'info' | 'warn'>
  queue: JobQueue
  isOn: (orgId: string) => boolean
  /** The Git hosts whose repositories are read for the organisation now. */
  providersOf: (orgId: string) => string[]
  /** Where the accounts of GitHub are, as `person_git_accounts` has it. */
  gitHubUrl: string
  /** Our App's own account at GitHub; null: there is no App. */
  botLogin: string | null
  requests: (orgId: string, repository: RequestsPlace) => RequestsOfHost
}

export function benefitEnv(deps: AppDeps): BenefitEnv {
  const isHostOn = hostOn(deps)
  return {
    db: deps.db,
    now: deps.now,
    log: deps.logger,
    queue: createJobQueue(deps.db),
    isOn: (orgId) => deps.flags.isEnabled(BENEFIT_FLAG, { orgId }),
    providersOf: (orgId) => PULL_REQUEST_PROVIDERS.filter((p) => isHostOn(orgId, p)),
    gitHubUrl: deps.git.github.webUrl.replace(/\/+$/, ''),
    botLogin: deps.git.app ? botLoginOf(deps.git.app.slug) : null,
    requests: requestsHost(deps),
  }
}
