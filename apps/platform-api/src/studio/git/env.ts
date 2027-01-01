/** What the jobs of a project's repository need (STU-11), and the host of a connected one. */
import type { Db } from '@nexgile/db'
import type { Notifier } from '../../notifications/notify.ts'
import type { Logger } from '../../observability/logger.ts'
import type { GitHostClient, RepoRef } from '../../specs/repo-sync/git-host.ts'
import { ownerAndName } from '../../specs/repo-sync/store.ts'
import type { ClassEnv } from '../classes/cases.ts'
import type { PackagePlaces } from '../reading/places.ts'
import type { LinkRow } from './links.ts'

/** A job waits longer for a place to read a whole package than a person does. */
export const PLACE_WAIT_MS = 60_000

export interface HostRepository {
  installationId: string
  gitRepositoryId: string
  provider: string
}

export interface StudioGitEnv extends ClassEnv {
  notifier: Notifier
  db: Db
  places: PackagePlaces
  host: (orgId: string, repo: HostRepository) => GitHostClient
  /** The flag `studio.enabled` for an organisation. */
  enabled: (orgId: string) => boolean
  /** Whether projects have branches there (`studio.gaps.lib`). */
  hasBranches: (orgId: string) => boolean
  publicUrl: string
  logger: Pick<Logger, 'info' | 'warn'>
  /** How long one job works on a project, in ms: with a hundred versions to write, others get their turn in between. */
  workMs?: number
  /** Waits so many ms before the next round of a branch to which others push. */
  rest?: (ms: number) => Promise<void>
}

export const hostOf = (env: Pick<StudioGitEnv, 'host'>, orgId: string, link: LinkRow): { host: GitHostClient; ref: RepoRef } => ({
  host: env.host(orgId, { installationId: link.installationId, gitRepositoryId: link.repositoryId, provider: link.provider }),
  ref: { orgId, repositoryId: link.repositoryId, ...ownerAndName(link.fullName) },
})
