/**
 * RPO-4: a made-up Bitbucket Cloud for the suites with a database. Each repository is in a workspace of its own, is
 * connected through the product's route with an access token, and has a real Git repository behind it
 * (`fake-bitbucket-cloud.ts`). Beside it a server of Bitbucket Data Center below a path of its host
 * (`fake-bitbucket-server.ts`), on which each repository is in a project of its own.
 */
import { randomBytes, randomUUID } from 'node:crypto'
import type { AuditSink } from '../../src/audit/sink.ts'
import { createGitTokenDeps, type GitTokenDeps } from '../../src/modules/git/connections.ts'
import type { Logger } from '../../src/observability/logger.ts'
import { MetricsRegistry } from '../../src/observability/metrics.ts'
import { API_HOST, createFakeBitbucketCloud, WEB_HOST, type FakeAccount, type FakeBitbucketCloud, type FakeBitbucketRepository, type FakeBitbucketWorkspace } from '../fakes/fake-bitbucket-cloud.ts'
import { createFakeBitbucketServer, type FakeBitbucketServer, type FakeServerRepository, type FakeServerToken, type FakeServerUser } from '../fakes/fake-bitbucket-server.ts'
import type { FileContent } from '../fakes/git-repository.ts'
import { createFakeNetwork, type FakeNetwork } from '../fakes/fake-network.ts'
import { serveSources, type SourceServer } from '../fakes/source-server.ts'
import { bitbucketDelivery, bitbucketServerDelivery } from '../fakes/bitbucket-webhook.ts'
import { BASE, type OrgsWorld, type Person, type WorldApp } from './two-orgs.ts'

export const BITBUCKET_PROJECT = 'SHOP'
export const BITBUCKET_REPOSITORY = 'web-shop'
export const BITBUCKET_WRITES = ['repository:write', 'pullrequest:write']

export interface ConnectedBitbucketRepository {
  workspace: FakeBitbucketWorkspace
  repository: FakeBitbucketRepository
  /** The connection's access token, of the workspace. */
  token: string
  /** Who acts with it. */
  account: FakeAccount
  installationId: string
  gitRepositoryId: string
  /** `contoso-3/web-shop` */
  fullName: string
  /** The repository's page. */
  url: string
}

/** A repository of the Data Center server. */
export type ConnectedServerRepository = Omit<ConnectedBitbucketRepository, 'workspace' | 'repository' | 'account'> & { repository: FakeServerRepository; account: FakeServerUser }

export interface BitbucketWorld {
  fake: FakeBitbucketCloud
  /** `https://bitbucket.contoso.test/git`; its project `P<n>` has the repository `web-shop`. */
  dataCenter: FakeBitbucketServer
  server: SourceServer
  net: FakeNetwork
  gitTokens: GitTokenDeps
  /** Every token that was made, for a search at the end. */
  secrets: string[]
  /** The kill switch, as the clients and jobs ask it. */
  enabled: { on: boolean }
  /** `METHOD host/path` of the requests to Bitbucket since the last call; of Git's with the ids that they ask for. */
  asked(): string[]
  connect(app: WorldApp, who: Person, orgId: string, options?: { visibility?: 'private' | 'public'; files?: Record<string, FileContent>; scopes?: string[] }): Promise<ConnectedBitbucketRepository>
  /** The same on the Data Center server, with the token of the project or of a person. */
  connectServer(app: WorldApp, who: Person, orgId: string, options?: { public?: boolean; files?: Record<string, FileContent>; permission?: FakeServerToken['permission']; person?: string }): Promise<ConnectedServerRepository>
  /** Makes the secret of a connection's webhook; the answer posts an event as the product that has it does, and gives the status. */
  hook(app: WorldApp, who: Person, orgId: string, installationId: string): Promise<(key: string, event: object, id?: string) => Promise<number>>
  stop(): Promise<void>
}

export async function bitbucketWorld(w: OrgsWorld, o: { auditSink: AuditSink; logger: Logger }): Promise<BitbucketWorld> {
  const now = () => w.clock.now
  const fake = createFakeBitbucketCloud({ now })
  const dataCenter = createFakeBitbucketServer({ basePath: '/git', now })
  const server = await serveSources([fake, dataCenter], { now })
  const net = createFakeNetwork()
  for (const host of [API_HOST, WEB_HOST, new URL(dataCenter.baseUrl).host]) net.route(host, { addresses: ['104.192.142.25'], port: server.port })
  const enabled = { on: true }
  const gitTokens: GitTokenDeps = {
    ...createGitTokenDeps({ db: w.t.db, config: w.config, auditSink: o.auditSink, logger: o.logger, keys: w.deps.keys, registry: new MetricsRegistry(), now, bitbucketEnabled: () => enabled.on }),
    fetchRules: { resolve: net.resolve, fetch: net.fetch },
  }
  gitTokens.bitbucket.sleep = async (ms) => void (w.clock.now += ms)
  const secrets: string[] = []
  let made = 0
  let read = 0
  return {
    fake,
    dataCenter,
    server,
    net,
    gitTokens,
    secrets,
    enabled,
    asked() {
      const part = server.seen.slice(read)
      read = server.seen.length
      return part.map((r) => [`${r.method} ${r.host}${r.path}`, ...(r.wants ?? [])].join(' '))
    },
    async connect(app, who, orgId, { visibility = 'private', files = { 'README.md': '# A fake repository\n' }, scopes = BITBUCKET_WRITES } = {}) {
      const name = `contoso-${++made}`
      const workspace = fake.workspace(name)
      workspace.project(BITBUCKET_PROJECT)
      const repository = workspace.repository(BITBUCKET_REPOSITORY, { project: BITBUCKET_PROJECT, private: visibility === 'private' })
      repository.write('main', files)
      const token = `ATCTT3xFfGN0${randomBytes(18).toString('base64url')}`
      secrets.push(token)
      const account = fake.token(token, { kind: 'workspace', target: name, scopes })
      const created = await app.call(who, 'POST', `/api/v1/orgs/${orgId}/git/connections`, { provider: 'bitbucket', baseUrl: `https://bitbucket.org/${name}`, label: `Bitbucket ${made}`, token }, { 'Idempotency-Key': randomUUID() })
      if (created.status !== 201) throw new Error(`the connection answered ${created.status} ${created.text}`)
      const [listed] = created.body.repositories as Array<{ id: string; fullName: string; htmlUrl: string }>
      return { workspace, repository, token, account, installationId: created.body.installation.id, gitRepositoryId: listed!.id, fullName: listed!.fullName, url: listed!.htmlUrl }
    },
    async connectServer(app, who, orgId, { public: open = false, files = { 'README.md': '# A fake repository\n' }, permission = 'write', person } = {}) {
      const project = `P${++made}`
      const repository = dataCenter.repository(`${project}/${BITBUCKET_REPOSITORY}`, { public: open })
      repository.write('main', files)
      const token = randomBytes(33).toString('base64')
      secrets.push(token)
      const account = dataCenter.token(token, { kind: person ? 'person' : 'project', target: project, permission, ...(person ? { user: dataCenter.user(person.toLowerCase().replaceAll(' ', '.'), person) } : {}) })
      const created = await app.call(who, 'POST', `/api/v1/orgs/${orgId}/git/connections`, { provider: 'bitbucket', baseUrl: `${dataCenter.baseUrl}/projects/${project}`, label: `Bitbucket ${made}`, token }, { 'Idempotency-Key': randomUUID() })
      if (created.status !== 201) throw new Error(`the connection answered ${created.status} ${created.text}`)
      const [listed] = created.body.repositories as Array<{ id: string; fullName: string; htmlUrl: string }>
      return { repository, token, account, installationId: created.body.installation.id, gitRepositoryId: listed!.id, fullName: listed!.fullName, url: listed!.htmlUrl }
    },
    async hook(app, who, orgId, installationId) {
      const made = await app.call(who, 'POST', `/api/v1/orgs/${orgId}/git/connections/${installationId}/webhook`, {})
      if (made.status !== 200) throw new Error(`the webhook answered ${made.status} ${made.text}`)
      secrets.push(made.body.secretToken)
      return async (key, event, id) => {
        const d = (key.startsWith('pr:') || key === 'repo:refs_changed' || key.startsWith('diagnostics:') ? bitbucketServerDelivery : bitbucketDelivery)(made.body.secretToken, key, event, { id })
        const res = await app.fetch(`${BASE}/api/v1/webhooks/bitbucket/${installationId}`, { method: 'POST', headers: d.headers, body: d.body })
        await res.body?.cancel()
        return res.status
      }
    },
    stop: () => server.stop(),
  }
}
