/** What "Write it for me" (MCH-4) works with, besides what the environments have. */
import { createJobQueue, type JobQueue, type OrgTx } from '@nexgile/db'
import type { AppDeps } from '../../http/deps.ts'
import { settingsOf } from '../../containers/store.ts'
import { usualHosts } from '../../modules/installation/workspaces.ts'
import { hostOn, repoSyncHost } from '../../specs/repo-sync/hosts.ts'
import { wikiModels, type WikiModels } from '../../wiki/model.ts'
import type { SourceEnv } from '../../wiki/source.ts'
import { environmentsEnvOf, type EnvironmentsEnv } from '../env.ts'

export interface ProposalsEnv extends EnvironmentsEnv {
  queue: JobQueue
  models: WikiModels
  /** Reads a repository, and nothing else. */
  sources: SourceEnv
  /** May write a branch and open a pull request. */
  writeHost: SourceEnv['host']
  /** What a build of the organisation reaches and may use. */
  offerOf(tx: OrgTx): Promise<{ hosts: string[]; hasPackages: boolean; hasDatabases: boolean; secrets: string[] }>
}

/** The kind of work in the budgets, and the name in the use of AI. */
export const PROPOSAL_USE = { work: 'other', source: 'environment_proposal', fakeModel: 'nexgile-fake-environment' } as const

/** No model where the organisation said that it uses no AI: the other things that environments do go on there. */
function models(deps: AppDeps): WikiModels {
  const all = wikiModels(deps, PROPOSAL_USE)
  const usesAi = (orgId: string) => deps.flags.isEnabled('cloud.ai', { orgId })
  return { of: async (orgId, wanted, by) => (usesAi(orgId) ? all.of(orgId, wanted, by) : null), names: async (tx, by) => (usesAi(tx.orgId) ? all.names(tx, by) : []) }
}

export function proposalsEnvOf(deps: AppDeps, env: EnvironmentsEnv = environmentsEnvOf(deps)): ProposalsEnv {
  return {
    ...env,
    queue: createJobQueue(deps.db),
    models: models(deps),
    sources: { db: deps.db, host: repoSyncHost(deps, 'repository_read'), isHostOn: hostOn(deps) },
    writeHost: repoSyncHost(deps, 'spec_export'),
    async offerOf(tx) {
      const [row] = await tx.named('environments.hosts')<{ hosts: unknown }>`select settings->'egress'->'allowedHosts' as hosts from organizations where id = ${tx.orgId}`
      const allowed = Array.isArray(row?.hosts) ? row.hosts.filter((host): host is string => typeof host === 'string') : []
      const secrets = await tx.named('environments.build_secrets')<{ name: string }>`
        select name from secrets where org_id = ${tx.orgId} and scope = 'org' and kind = 'env' and for_builds order by name limit 100`
      return {
        hosts: [...new Set([...usualHosts(deps.config), ...allowed])],
        hasPackages: deps.flags.isEnabled('cloud.containers', { orgId: tx.orgId }) && (await settingsOf(tx)).isOn,
        hasDatabases: deps.flags.isEnabled('cloud.side_services', { orgId: tx.orgId }),
        secrets: secrets.map((s) => s.name),
      }
    },
  }
}
