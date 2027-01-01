/** The readers of the running service (SCN-3): each with the key that this organisation has for its scanner, read when it is asked and kept nowhere. */
import { createJobQueue } from '@nexgile/db'
import { callCodeIndex } from '../../code-index/env.ts'
import type { AppDeps } from '../../http/deps.ts'
import { getInstallation } from '../../modules/git/github/store.ts'
import { rulesOf } from '../../modules/git/connections.ts'
import { credentialOf, tokenOf } from '../../modules/git/token-store.ts'
import { codeAt, type ScannedRepository } from '../findings/code.ts'
import { findingsEnv } from '../findings/index.ts'
import { type SourcesEnv, SOURCE_LIMITS } from './env.ts'
import { gitHubAlerts, gitHubTrouble } from './github.ts'
import { gitLabReport } from './gitlab.ts'
import { ask, type CallRules } from './http.ts'
import { gitHubPipeline, gitLabPipeline, type PipelineReader } from './pipeline.ts'
import { SourceTrouble, type ScannerReader } from './scanner.ts'
import { snyk } from './snyk.ts'
import { SONAR_CLOUD, sonarQube } from './sonarqube.ts'
import { keyOf, type SourceRow } from './store.ts'

type Deps = Pick<AppDeps, 'config' | 'db' | 'flags' | 'git' | 'gitTokens' | 'keys' | 'now'>

/** The rules of the network for a scanner: the same as for a Git server of one's own. */
export function scannerRules(deps: Pick<Deps, 'gitTokens' | 'now'>): CallRules {
  return { fetch: rulesOf(deps.gitTokens), now: deps.now }
}

/** GitHub: the rights that the organisation gave the App, and tokens for this repository alone. */
async function gitHubAccess(deps: Deps, orgId: string, repository: ScannedRepository) {
  const installation = await deps.db.withOrg(orgId, (tx) => getInstallation(tx, repository.installationId), { name: 'security.source_installation' })
  if (!installation) throw new SourceTrouble('connection_gone', 'installation')
  const { tokens } = deps.git.requireApp()
  return {
    granted: installation.permissions,
    token: async (permissions: NonNullable<Parameters<typeof tokens.installationToken>[0]['permissions']>) =>
      (await tokens.installationToken({ orgId, installationId: repository.installationId, repositoryIds: [repository.id], permissions, purpose: 'platform' })).token,
  }
}

/** GitLab: the token of the connection through which this repository came. */
async function gitLabAccess(deps: Deps, orgId: string, repository: ScannedRepository) {
  const found = await deps.db.withOrg(
    orgId,
    async (tx) => {
      const credential = await credentialOf(tx, repository.installationId)
      const token = credential?.state === 'valid' ? await tokenOf(tx, (t, c, value) => deps.keys.decryptForOrg(t, c, value), repository.installationId) : null
      const [row] = await tx.named('security.source_gitlab')<{ externalId: string }>`select external_id as "externalId" from repositories where org_id = ${tx.orgId} and id = ${repository.id}`
      return credential && token && row ? { credential, token, projectId: row.externalId.split('@')[0]! } : null
    },
    { name: 'security.source_gitlab' },
  )
  if (!found) throw new SourceTrouble('connection_gone', 'credential')
  const { credential, token, projectId } = found
  return { address: credential.baseUrl, token, projectId, rules: rulesOf(deps.gitTokens, { orgId, credential }) }
}

export function readersOf(deps: Deps): Pick<SourcesEnv, 'readerOf' | 'readerWith' | 'pipelineOf'> {
  const { now } = deps
  const readerWith: SourcesEnv['readerWith'] = ({ kind, address, account }, key) =>
    kind === 'snyk' ? snyk({ address: address!, key, account: account!, rules: scannerRules(deps) }) : sonarQube({ address: address ?? SONAR_CLOUD, key, account, rules: scannerRules(deps) })
  return {
    readerWith,

    async readerOf(orgId: string, source: SourceRow, repository: ScannedRepository | null): Promise<ScannerReader> {
      if (source.kind === 'github') return gitHubAlerts({ client: deps.git.client, repository: repository!.fullName, ...(await gitHubAccess(deps, orgId, repository!)), now })
      if (source.kind === 'gitlab') {
        const { address, token, rules } = await gitLabAccess(deps, orgId, repository!)
        return gitLabReport({ address, token, rules: { fetch: rules, now } })
      }
      const key = await deps.db.withOrg(orgId, (tx) => keyOf(tx, (t, c, value) => deps.keys.decryptForOrg(t, c, value), source.id), { name: 'security.source_key' })
      if (!key) throw new SourceTrouble('key_refused', 'key')
      return readerWith(source, key)
    },

    async pipelineOf(orgId: string, _source: SourceRow, repository: ScannedRepository): Promise<PipelineReader> {
      if (repository.provider === 'github') {
        const { token } = await gitHubAccess(deps, orgId, repository)
        const told = async <T>(op: string, ask: () => Promise<T>): Promise<T> => {
          try {
            return await ask()
          } catch (error) {
            throw gitHubTrouble(op, error)
          }
        }
        const auth = () => told('token', () => token({ actions: 'read', metadata: 'read' }))
        const get = (path: string, query?: Record<string, string>) =>
          told('artifacts', async () => (await deps.git.client.request<unknown>({ endpoint: 'security.artifacts', path, auth: { kind: 'token', token: await auth() }, ...(query ? { query } : {}) })).data)
        return gitHubPipeline({ apiUrl: deps.git.client.apiUrl, repository: repository.fullName, token: auth, get, rules: rulesOf(deps.gitTokens), now })
      }
      const { address, token, projectId, rules } = await gitLabAccess(deps, orgId, repository)
      const get = async (path: string, query: Record<string, string> = {}) =>
        (await ask({ fetch: rules, now }, { op: 'jobs', url: new URL(`${address}/api/v4${path}?${new URLSearchParams(query)}`), headers: { 'private-token': token } })).json
      return gitLabPipeline({ address, projectId, token, get, rules, now })
    },
  }
}

export function sourcesEnv(deps: AppDeps): SourcesEnv {
  return {
    db: deps.db, queue: createJobQueue(deps.db), logger: deps.logger, now: deps.now, findings: findingsEnv(deps), ...readersOf(deps),
    codeAt: (orgId, repository, place) => codeAt(deps, orgId, repository, place), limits: SOURCE_LIMITS,
    codeGraph: {
      enabled: (orgId) => deps.flags.isEnabled('specs.code_index', { orgId }) && deps.flags.isEnabled('cloud.findings', { orgId }),
      reach: (target, request, timeoutMs) => callCodeIndex<unknown>(deps, target, 'codeGraph:reach', [request], { timeoutMs }),
    },
  }
}
