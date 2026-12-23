/** RUL-1: the check of evidence from code in the running service: GitHub and GitLab with contents read. */
import type { AppDeps } from '../../http/deps.ts'
import { repoSyncHost } from '../repo-sync/hosts.ts'
import type { CodeCheckEnv } from './check.ts'

export function codeCheckEnv(deps: AppDeps): CodeCheckEnv {
  return {
    db: deps.db,
    // the host is made for a repository when it is first asked: a service without a GitHub App has none, and is `silent`
    host: (orgId, repo) => repoSyncHost(deps, 'spec_link_check')(orgId, repo),
    access: { db: deps.db, git: deps.git },
    releasesOn: (orgId) => deps.flags.isEnabled('specs.code_releases', { orgId }),
    now: deps.now,
    logger: deps.logger,
  }
}
