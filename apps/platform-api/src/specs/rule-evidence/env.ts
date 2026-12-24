/** RUL-1: the check of evidence from code in the running service: GitHub and GitLab with contents read. */
import type { AppDeps } from '../../http/deps.ts'
import { hiddenFromAgent } from '../design-docs/agent-ignore.ts'
import { sharedTrees } from '../design-docs/link-check.ts'
import { repoSyncHost } from '../repo-sync/hosts.ts'
import type { CodeCheckEnv } from './check.ts'

/** DBR-7: lines of a test are told apart from other code, and a test that is switched off is no evidence. */
export const TEST_EVIDENCE_FLAG = 'specs.test_evidence'

export function codeCheckEnv(deps: AppDeps): CodeCheckEnv {
  return {
    db: deps.db,
    // the host is made for a repository when it is first asked: a service without a GitHub App has none, and is `silent`
    host: (orgId, repo) => repoSyncHost(deps, 'spec_link_check')(orgId, repo),
    hidden: (host, ref, repo) => hiddenFromAgent({ trees: sharedTrees, db: deps.db, now: deps.now, logger: deps.logger }, host, ref, repo),
    access: { db: deps.db, git: deps.git },
    releasesOn: (orgId) => deps.flags.isEnabled('specs.code_releases', { orgId }),
    now: deps.now,
    logger: deps.logger,
    events: { audit: deps.auditSink, onActivityJob: (subscriber) => deps.metrics.specsActivityJobsEnqueued.inc({ subscriber }) },
    testsOn: (orgId) => deps.flags.isEnabled(TEST_EVIDENCE_FLAG, { orgId }),
  }
}
