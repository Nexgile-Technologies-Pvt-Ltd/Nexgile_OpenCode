/** What the home of the company map in a repository needs of the running service (USE-9). */
import { createJobQueue, type Db, type JobQueue } from '@nexgile/db'
import type { AppDeps } from '../../../http/deps.ts'
import type { Logger } from '../../../observability/logger.ts'
import type { GitHostClient } from '../../../specs/repo-sync/git-host.ts'
import { hostOn, repoSyncHost, type RepositoryPlace } from '../../../specs/repo-sync/hosts.ts'
import { COMPANY_MAP_FLAG } from '../../flag.ts'
import type { Viewer } from '../../access.ts'
import { ITSELF } from '../../watch/look.ts'
import type { BringingIn, FilesEnv } from '../bring-in.ts'
import type { MapFiles } from '../thread.ts'

export interface HomeEnv extends FilesEnv {
  db: Db
  queue: JobQueue
  log: Pick<Logger, 'info' | 'warn'>
  isOn: (orgId: string) => boolean
  /** Whether files of this kind of host are read for the organisation now. */
  isHostOn: (orgId: string, provider: string) => boolean
  /** May write a branch and a pull request, and nothing is written on another branch. */
  host: (orgId: string, repo: RepositoryPlace) => GitHostClient
  publicUrl: string
}

export const homeEnv = (deps: AppDeps, files: MapFiles): HomeEnv => ({
  db: deps.db, now: deps.now, audit: deps.auditSink, log: deps.logger, files, queue: createJobQueue(deps.db), isOn: (orgId) => deps.flags.isEnabled(COMPANY_MAP_FLAG, { orgId }),
  isHostOn: hostOn(deps), host: repoSyncHost(deps, 'spec_export'), publicUrl: deps.config.publicUrl,
})

/** The files are of the whole map, so whoever chose the home may ask every source. Of a document that not everybody may open only that there is one stands in them. */
export const WHOLE: Viewer = { userId: null, standing: { role: 'owner' }, isPerson: false }
/** Nobody knows who wrote a commit: a name in it can be anything. So the change is of the program, and whoever approves it is asked as for every find. */
export const byRepository = (orgId: string): BringingIn => ({ orgId, writer: null, doer: ITSELF, decider: null, viewerNow: () => Promise.resolve(WHOLE) })
