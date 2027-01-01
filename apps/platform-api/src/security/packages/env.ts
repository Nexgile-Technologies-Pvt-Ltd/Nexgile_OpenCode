/** What the packages of repositories and the known weaknesses work with (SCN-4): the platform's parts, or a test's. */
import { createJobQueue, type Db, type JobQueue } from '@nexgile/db'
import type { AppDeps } from '../../http/deps.ts'
import { fetchOut } from '../../modules/installation/gate.ts'
import type { Logger } from '../../observability/logger.ts'
import type { GitHostClient } from '../../specs/repo-sync/git-host.ts'
import { hostOn, repoSyncHost } from '../../specs/repo-sync/hosts.ts'
import { readsFilesOf } from '../../specs/repo-sync/store.ts'
import { findingsEnv, type FindingsEnv } from '../findings/index.ts'
import type { ScannedRepository } from '../findings/code.ts'

export const PACKAGE_LIMITS = {
  /** Places that one look asks for, of all and of one organisation: a Git host allows so many questions an hour. */
  dueAtOnce: 60,
  dueOfOne: 20,
  /** A place is looked at again after this, whether or not somebody pushed: word of a push can be lost. */
  everyMs: 24 * 3_600_000,
  /** After a host gave no answer, or a place could not be read. */
  againMs: 15 * 60_000,
  /** One job reads one place so long at most. */
  readMs: 4 * 60_000,
  /** Entries of the list of files of one repository. */
  entries: 500_000,
  /** Files that tell packages, in one place, and packages in one file. */
  files: 300,
  packages: 50_000,
  fileBytes: 32_000_000,
  filesAtOnce: 4,
  /** Versions of one repository that people mark. */
  marked: 20,
} as const

export interface PackagesEnv {
  db: Db
  queue: JobQueue
  logger: Logger
  now: () => number
  findings: FindingsEnv
  /** The Git host of a repository; null when its files are not read. */
  hostOf: (orgId: string, repository: ScannedRepository) => GitHostClient | null
  limits: { [K in keyof typeof PACKAGE_LIMITS]: number }
  /** The open database of weaknesses (advisories.ts). */
  advisoriesUrl: string | null
  fetch: typeof fetch
}

export const packagesEnv = (deps: AppDeps): PackagesEnv => ({
  db: deps.db,
  queue: createJobQueue(deps.db),
  logger: deps.logger,
  now: deps.now,
  findings: findingsEnv(deps),
  hostOf: (orgId, { id, provider, installationId }) =>
    readsFilesOf(provider) && hostOn(deps)(orgId, provider) ? repoSyncHost(deps, 'repository_read')(orgId, { provider, installationId, gitRepositoryId: id }) : null,
  limits: PACKAGE_LIMITS,
  advisoriesUrl: deps.config.advisoriesUrl,
  fetch: fetchOut('weaknesses'),
})
