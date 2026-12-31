/** What the wikis of repositories need of the running service (docs/cloud/repository-wiki.md). */
import { createJobQueue, type JobQueue } from '@nexgile/db'
import type { AppDeps } from '../http/deps.ts'
import { hostOn, repoSyncHost } from '../specs/repo-sync/hosts.ts'
import { wikiModels } from './model.ts'
import type { WikiRunEnv } from './run.ts'

export const WIKI_FLAG = 'cloud.repository_wiki'

export interface WikiEnv extends WikiRunEnv {
  queue: JobQueue
  isOn: (orgId: string) => boolean
  /** For the pull request: may write a branch, and nothing else is written there. */
  writeHost: WikiRunEnv['host']
}

export function wikiEnv(deps: AppDeps): WikiEnv {
  return {
    db: deps.db,
    now: deps.now,
    log: deps.logger,
    models: wikiModels(deps),
    host: repoSyncHost(deps, 'repository_read'),
    writeHost: repoSyncHost(deps, 'spec_export'),
    isHostOn: hostOn(deps),
    queue: createJobQueue(deps.db),
    isOn: (orgId) => deps.flags.isEnabled(WIKI_FLAG, { orgId }),
  }
}
