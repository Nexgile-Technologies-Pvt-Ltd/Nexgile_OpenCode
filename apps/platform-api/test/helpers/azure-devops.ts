/**
 * RPO-3.2: a made-up Azure DevOps for the suites with a database. Each repository is in an organisation of its own, is
 * connected through the product's route with a service principal, and has a real Git repository behind it
 * (`fake-azure-devops.ts`). Its names hold a space, an ampersand and letters of another language, as a customer's may.
 */
import { randomBytes, randomUUID } from 'node:crypto'
import type { AuditSink } from '../../src/audit/sink.ts'
import { createGitTokenDeps, type GitTokenDeps } from '../../src/modules/git/connections.ts'
import type { Logger } from '../../src/observability/logger.ts'
import { MetricsRegistry } from '../../src/observability/metrics.ts'
import { createFakeAzureDevOps, DEVOPS_HOST, ENTITLEMENTS_HOST, LOGIN_HOST, type FakeAzureDevOps, type FakeAzureOrganisation, type FakeAzureRepository } from '../fakes/fake-azure-devops.ts'
import type { FileContent } from '../fakes/git-repository.ts'
import { createFakeNetwork, type FakeNetwork } from '../fakes/fake-network.ts'
import { serveSources, type SourceServer } from '../fakes/source-server.ts'
import { azureDelivery } from '../fakes/azure-webhook.ts'
import { BASE, type OrgsWorld, type Person, type WorldApp } from './two-orgs.ts'

export const AZURE_PROJECT = 'Fabrikam Fiber'
export const AZURE_REPOSITORY = 'Web & Shop Österreich'

export interface ConnectedAzureRepository {
  organisation: FakeAzureOrganisation
  /** `contoso-3` */
  organisationName: string
  repository: FakeAzureRepository
  /** The service principal of the connection. */
  clientId: string
  /** Its id there. */
  userId: string
  installationId: string
  gitRepositoryId: string
  /** `contoso-3/Fabrikam Fiber/Web & Shop Österreich` */
  fullName: string
  /** The repository's page. */
  url: string
}

export interface AzureDevOpsWorld {
  fake: FakeAzureDevOps
  server: SourceServer
  net: FakeNetwork
  gitTokens: GitTokenDeps
  /** Every secret that was made, for a search at the end. */
  secrets: string[]
  /** The kill switch, as the clients and jobs ask it. */
  enabled: { on: boolean }
  /** `METHOD /path` of the requests to Azure DevOps since the last call, without its sign-ins. */
  asked(): string[]
  connect(app: WorldApp, who: Person, orgId: string, options?: { visibility?: 'private' | 'public'; files?: Record<string, FileContent>; role?: 'reader' | 'contributor' }): Promise<ConnectedAzureRepository>
  /** Makes the service hooks' password of a connection; the answer posts an event as Azure DevOps does and gives the status. */
  hook(app: WorldApp, who: Person, orgId: string, installationId: string): Promise<(event: object) => Promise<number>>
  stop(): Promise<void>
}

export async function azureDevOpsWorld(w: OrgsWorld, o: { auditSink: AuditSink; logger: Logger }): Promise<AzureDevOpsWorld> {
  const now = () => w.clock.now
  const fake = createFakeAzureDevOps({ now })
  const server = await serveSources([fake], { now })
  const net = createFakeNetwork()
  for (const host of [DEVOPS_HOST, ENTITLEMENTS_HOST, LOGIN_HOST]) net.route(host, { addresses: ['13.107.42.20'], port: server.port })
  const enabled = { on: true }
  const gitTokens: GitTokenDeps = {
    ...createGitTokenDeps({ db: w.t.db, config: w.config, auditSink: o.auditSink, logger: o.logger, keys: w.deps.keys, registry: new MetricsRegistry(), now, azureEnabled: () => enabled.on }),
    fetchRules: { resolve: net.resolve, fetch: net.fetch },
  }
  const secrets: string[] = []
  let made = 0
  let read = 0
  return {
    fake,
    server,
    net,
    gitTokens,
    secrets,
    enabled,
    asked() {
      const part = server.seen.slice(read)
      read = server.seen.length
      return part.filter((r) => r.host === DEVOPS_HOST).map((r) => `${r.method} ${r.path}`)
    },
    async connect(app, who, orgId, { visibility = 'private', files = { 'README.md': '# A fake repository\n' }, role = 'contributor' } = {}) {
      const organisationName = `contoso-${++made}`
      const organisation = fake.organisation(organisationName)
      organisation.project(AZURE_PROJECT, { visibility })
      const repository = organisation.repository(AZURE_PROJECT, AZURE_REPOSITORY)
      repository.write('main', files)
      const clientId = randomUUID()
      const secret = `made-up-${randomBytes(18).toString('base64url')}`
      secrets.push(secret)
      fake.app({ clientId, secret })
      const userId = organisation.user(clientId, { projects: { [AZURE_PROJECT]: role } })
      const created = await app.call(
        who,
        'POST',
        `/api/v1/orgs/${orgId}/git/connections`,
        { provider: 'azure_devops', baseUrl: `https://dev.azure.com/${organisationName}`, label: `Azure ${made}`, signIn: { method: 'client_secret', tenant: fake.tenantName, clientId, secret } },
        { 'Idempotency-Key': randomUUID() },
      )
      if (created.status !== 201) throw new Error(`the connection answered ${created.status} ${created.text}`)
      const [listed] = created.body.repositories as Array<{ id: string; fullName: string; htmlUrl: string }>
      return { organisation, organisationName, repository, clientId, userId, installationId: created.body.installation.id, gitRepositoryId: listed!.id, fullName: listed!.fullName, url: listed!.htmlUrl }
    },
    async hook(app, who, orgId, installationId) {
      const made = await app.call(who, 'POST', `/api/v1/orgs/${orgId}/git/connections/${installationId}/webhook`, {})
      if (made.status !== 200) throw new Error(`the service hook answered ${made.status} ${made.text}`)
      secrets.push(made.body.secretToken)
      return async (event) => {
        const d = azureDelivery(made.body.secretToken, event)
        const res = await app.fetch(`${BASE}/api/v1/webhooks/azure-devops/${installationId}`, { method: 'POST', headers: d.headers, body: d.body })
        await res.body?.cancel()
        return res.status
      }
    },
    stop: () => server.stop(),
  }
}
