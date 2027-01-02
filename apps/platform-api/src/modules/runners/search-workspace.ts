/**
 * What the workspace of a search reaches (SCN-2): the hosts of the organisation's AI connections and the Git host of its repository, and nothing
 * else. The code that is read there may be written by somebody who wants it elsewhere; whatever an agent is talked into, there is nowhere to send it.
 *
 * The machine of the code index (WIS-1) reaches less: the Git hosts of its repositories alone. No agent works there, and what it reads may lead nowhere.
 *
 * So its list is the whole list (`NEXGILE_EGRESS_ONLY_LISTED`, env.ts): not the package registries that every other runner gets, not the other AI
 * providers, not the hosts that the organisation added for its people. The hosts of GitLab, Azure DevOps, Bitbucket and plain Git servers come
 * with the workspace's repository (`workspaceTokenHosts`), as for every workspace.
 */
import type { Db, OrgTx } from '@nexgile/db'
import type { PlatformConfig } from '../../config.ts'
import { workspaceModelHosts } from '../ai-settings/model-hosts.ts'
import { isClosed } from '../installation/gate.ts'
import { egressHostsOf, registerWorkspaceEgressHosts } from './env.ts'

export async function searchHosts(tx: OrgTx, github: Pick<PlatformConfig['github'], 'webUrl' | 'apiUrl'>, workspaceId: string): Promise<string[]> {
  const [workspace] = await tx.named('runners.search_workspace')<{ onGitHub: boolean; asksModel: boolean }>`
    select w.kind = 'search_agent' as "asksModel", exists (select 1 from workspace_repositories wr join repositories r on r.org_id = wr.org_id and r.id = wr.repository_id
      where wr.org_id = w.org_id and wr.workspace_id = w.id and r.provider = 'github') as "onGitHub"
    from workspaces w where w.org_id = ${tx.orgId} and w.id = ${workspaceId} and w.kind in ('search_agent', 'code_index')`
  if (!workspace) return []
  return [...(workspace.onGitHub && !isClosed('git_host') ? [...egressHostsOf(github.webUrl), ...egressHostsOf(github.apiUrl)] : []), ...(workspace.asksModel && !isClosed('model') ? await workspaceModelHosts(tx, workspaceId) : [])]
}

/** Returns the function that ends it. */
export const registerSearchHosts = (db: Pick<Db, 'withOrg'>, config: Pick<PlatformConfig, 'github'>): (() => void) =>
  registerWorkspaceEgressHosts((orgId, workspaceId) => db.withOrg(orgId, (tx) => searchHosts(tx, config.github, workspaceId), { name: 'runners.search_hosts' }))
