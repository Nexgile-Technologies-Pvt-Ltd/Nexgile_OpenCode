/**
 * PRQ-6 (#2320): the four Git servers that are not GitHub, each with a repository, people who sign in there and an application for
 * it, connected to one organisation: a GitLab below a path of its host, an organisation of Azure DevOps, a workspace of Bitbucket
 * Cloud and a server of Bitbucket Data Center. Names hold a space, an ampersand and umlauts where the server allows them.
 */
import { randomBytes, randomUUID } from 'node:crypto'
import type { GitSignInProvider } from '@nexgile/platform-client'
import { createAuditSink } from '../../src/audit/sink.ts'
import { createGitTokenDeps, type GitTokenDeps } from '../../src/modules/git/connections.ts'
import { createCapturingLogger } from '../../src/observability/logger.ts'
import { MetricsRegistry } from '../../src/observability/metrics.ts'
import { createFakeAzureDevOps, DEVOPS_HOST, ENTITLEMENTS_HOST, LOGIN_HOST } from '../fakes/fake-azure-devops.ts'
import { API_HOST, createFakeBitbucketCloud, WEB_HOST } from '../fakes/fake-bitbucket-cloud.ts'
import { createFakeBitbucketServer } from '../fakes/fake-bitbucket-server.ts'
import { createFakeGitLab } from '../fakes/fake-gitlab.ts'
import { createFakeNetwork, type FakeNetwork } from '../fakes/fake-network.ts'
import type { FakePeopleOAuth } from '../fakes/fake-people-oauth.ts'
import { serveSources } from '../fakes/source-server.ts'
import { git } from '../../../../infra/dev/fake-github/repos.ts'
import type { OrgsWorld, Person, WorldApp } from './two-orgs.ts'

export type ServerName = 'GitLab' | 'Azure DevOps' | 'Bitbucket Cloud' | 'Bitbucket Data Center'
export const SERVER_NAMES: readonly ServerName[] = ['GitLab', 'Azure DevOps', 'Bitbucket Cloud', 'Bitbucket Data Center']

/** What a commit gets, and what the server calls them. */
export interface KnownPerson {
  login: string
  name: string
  email: string
}

export interface PeopleServer {
  name: ServerName
  provider: GitSignInProvider
  /** As the pages name it. */
  baseUrl: string
  fullName: string
  /** The repository's clone address. */
  cloneUrl: string
  /** What an Admin enters. */
  application: { clientId: string; clientSecret: string; tenant?: string }
  oauth: FakePeopleOAuth
  /** Olivia may write to the repository, Rita only read. Max is known to the sign-in and is nobody at this server. */
  olivia: KnownPerson
  rita: KnownPerson
  max: string | null
  /** A branch that takes no push in a person's name, and one that is made there with a new name. */
  guarded: string[]
  /** The words of the server for a request that merges. */
  gitDir(): string
  pulls(): Array<{ title: string; author: string; draft: boolean; number: number }>
  /** The organisation's own access there. */
  ownToken: string
}

export interface PeopleServers {
  net: FakeNetwork
  gitTokens: GitTokenDeps
  all: Record<ServerName, PeopleServer>
  gitlab: ReturnType<typeof createFakeGitLab>
  azure: ReturnType<typeof createFakeAzureDevOps>
  cloud: ReturnType<typeof createFakeBitbucketCloud>
  dataCenter: ReturnType<typeof createFakeBitbucketServer>
  lines: string[]
  /** `false`: the servers of this kind are switched off for the deployment. */
  enabled: { azure: boolean; bitbucket: boolean }
  /** Connects one; the id of its repository and of the connection. */
  connect(app: WorldApp, who: Person, orgId: string, name: ServerName): Promise<{ repositoryId: string; installationId: string }>
  stop(): Promise<void>
}

const secret = () => `made-up-${randomBytes(18).toString('base64url')}`

export async function peopleServers(w: OrgsWorld, callback: string): Promise<PeopleServers> {
  const now = () => w.clock.now
  const net = createFakeNetwork()
  const { logger, lines } = createCapturingLogger({ level: 'debug' })
  const enabled = { azure: true, bitbucket: true }
  const gitTokens: GitTokenDeps = {
    ...createGitTokenDeps({ db: w.t.db, config: w.config, auditSink: createAuditSink({ db: w.t.db, env: 'test' }), logger, keys: w.deps.keys, registry: new MetricsRegistry(), now, azureEnabled: () => enabled.azure, bitbucketEnabled: () => enabled.bitbucket }),
    fetchRules: { resolve: net.resolve, fetch: net.fetch },
  }
  gitTokens.bitbucket.sleep = async (ms) => void (w.clock.now += ms)

  // ── GitLab, below a path of its host ───────────────────────────────────────
  const gitlab = createFakeGitLab({ baseUrl: 'https://git.contoso.test/gitlab', now })
  net.route('git.contoso.test', { addresses: ['93.184.216.34'], port: gitlab.port })
  gitlab.addGroup({ id: 7, fullPath: 'shop/web' })
  gitlab.addProject({ id: 70, path: 'orders', groupId: 7, protectedBranches: ['main', 'release/*'], protectedTags: ['v*'] })
  gitlab.seedRepository(70, { 'README.md': '# Orders\n' })
  const gitlabToken = `glpat-${secret()}`
  gitlab.addToken(gitlabToken, { kind: 'project', targetId: 70, scopes: ['api', 'read_repository', 'write_repository'] })
  gitlab.people.add({ id: 501, login: 'olivia.m', name: 'Olivia Müller', email: 'olivia@contoso.test', commitEmail: '501-olivia.m@users.noreply.git.contoso.test', roles: { 70: 'developer' } })
  gitlab.people.add({ id: 502, login: 'rita', name: 'Rita', email: 'rita@contoso.test', roles: { 70: 'reporter' } })
  const gitlabApp = { clientId: randomBytes(32).toString('hex'), clientSecret: `gloas-${secret()}` }
  gitlab.people.oauth.register({ clientId: gitlabApp.clientId, secret: gitlabApp.clientSecret, redirectUris: [callback], scopes: ['api', 'write_repository', 'read_user'] })

  // ── Azure DevOps ───────────────────────────────────────────────────────────
  const azure = createFakeAzureDevOps({ now })
  const contoso = azure.organisation('contoso')
  contoso.project('Fabrikam Fiber')
  const web = contoso.repository('Fabrikam Fiber', 'Web & Shop Österreich')
  web.write('main', { 'README.md': '# Shop\n' })
  web.guarded.add('main')
  const own = { clientId: randomUUID(), secret: secret() }
  azure.app(own)
  contoso.user(own.clientId, { projects: { 'Fabrikam Fiber': 'contributor' } })
  for (const [email, name, role] of [['olivia@contoso.test', 'Olivia Müller', 'contributor'], ['rita@contoso.test', 'Rita', 'reader']] as const) {
    azure.person(email, name)
    contoso.user(email, { projects: { 'Fabrikam Fiber': role } })
  }
  azure.person('max@contoso.test', 'Max')
  const azureApp = { clientId: randomUUID(), clientSecret: secret(), tenant: azure.tenantId }
  azure.people.register({ clientId: azureApp.clientId, secret: azureApp.clientSecret, redirectUris: [callback], scopes: ['vso.code_write'] })

  // ── Bitbucket ──────────────────────────────────────────────────────────────
  const cloud = createFakeBitbucketCloud({ now })
  const shop = cloud.workspace('contoso').repository('web-shop', { project: 'SHOP' })
  shop.write('main', { 'README.md': '# Shop\n' })
  shop.write('develop', { 'next.md': 'next\n' })
  shop.branchingModel = { development: 'develop', production: 'main', releasePrefix: 'release/' }
  const cloudToken = `ATCTT3xFfGN0${secret()}`
  cloud.token(cloudToken, { kind: 'workspace', target: 'contoso', scopes: ['repository:write', 'pullrequest:write'] })
  const address = (email: string, more: object = {}) => ({ email, is_primary: true, is_confirmed: true, ...more })
  cloud.signsIn({ name: 'Olivia Müller', nickname: 'olivia', emails: [address('old@contoso.test', { is_primary: false }), address('not-yet@contoso.test', { is_primary: false, is_confirmed: false }), address('olivia@contoso.test')], workspaces: { contoso: 'write' } })
  cloud.signsIn({ name: 'Rita', nickname: 'rita', emails: [address('rita@contoso.test')], workspaces: { contoso: 'read' } })
  cloud.signsIn({ name: 'Max', nickname: 'max', emails: [address('max@contoso.test', { is_confirmed: false })], workspaces: { contoso: 'write' } })
  const cloudApp = { clientId: randomBytes(9).toString('base64url'), clientSecret: secret() }
  cloud.oauth.register({ clientId: cloudApp.clientId, secret: cloudApp.clientSecret, redirectUris: [callback], scopes: ['account', 'email', 'pullrequest:write'] })

  const dataCenter = createFakeBitbucketServer({ basePath: '/git', now })
  const ledger = dataCenter.repository('LEDGER/books', { mainBranch: 'trunk' })
  ledger.write('trunk', { 'README.md': '# Books\n' })
  ledger.branchingModel = { development: 'trunk', production: null, releasePrefix: 'release/' }
  const serverToken = randomBytes(33).toString('base64')
  dataCenter.token(serverToken, { kind: 'project', target: 'LEDGER', permission: 'write' })
  dataCenter.signsIn(dataCenter.user('olivia', 'Olivia Müller'), { LEDGER: 'write' })
  dataCenter.signsIn(dataCenter.user('rita', 'Rita'), { LEDGER: 'read' })
  const serverApp = { clientId: randomBytes(16).toString('hex'), clientSecret: secret() }
  dataCenter.oauth.register({ clientId: serverApp.clientId, secret: serverApp.clientSecret, redirectUris: [callback], scopes: ['REPO_WRITE', 'REPO_READ'] })

  const sources = await serveSources([azure, cloud, dataCenter], { now })
  for (const host of [DEVOPS_HOST, ENTITLEMENTS_HOST, LOGIN_HOST, API_HOST, WEB_HOST, new URL(dataCenter.baseUrl).host]) net.route(host, { addresses: ['104.192.142.25'], port: sources.port })

  const all: Record<ServerName, PeopleServer> = {
    GitLab: {
      name: 'GitLab', provider: 'gitlab', baseUrl: gitlab.baseUrl, fullName: 'shop/web/orders', cloneUrl: `${gitlab.baseUrl}/shop/web/orders.git`, application: gitlabApp, oauth: gitlab.people.oauth, ownToken: gitlabToken,
      olivia: { login: 'olivia.m', name: 'Olivia Müller', email: '501-olivia.m@users.noreply.git.contoso.test' }, rita: { login: 'rita', name: 'Rita', email: 'rita@contoso.test' }, max: null, guarded: ['main'],
      gitDir: () => gitlab.repositoryPath(70),
      pulls: () => gitlab.mergeRequests(70).map((mr) => ({ title: mr.title, author: mr.author, draft: mr.draft, number: mr.iid })),
    },
    'Azure DevOps': {
      name: 'Azure DevOps', provider: 'azure_devops', baseUrl: 'https://dev.azure.com/contoso', fullName: 'contoso/Fabrikam Fiber/Web & Shop Österreich', cloneUrl: 'https://dev.azure.com/contoso/Fabrikam%20Fiber/_git/Web%20%26%20Shop%20%C3%96sterreich', application: azureApp, oauth: azure.people, ownToken: own.secret,
      olivia: { login: 'olivia@contoso.test', name: 'Olivia Müller', email: 'olivia@contoso.test' }, rita: { login: 'rita@contoso.test', name: 'Rita', email: 'rita@contoso.test' }, max: 'max@contoso.test', guarded: ['main'],
      gitDir: () => web.git.dir,
      pulls: () => web.pullRequests.map((p) => ({ title: p.title, author: p.author.email, draft: p.draft, number: p.id })),
    },
    'Bitbucket Cloud': {
      name: 'Bitbucket Cloud', provider: 'bitbucket', baseUrl: 'https://bitbucket.org/contoso', fullName: 'contoso/web-shop', cloneUrl: 'https://bitbucket.org/contoso/web-shop.git', application: cloudApp, oauth: cloud.oauth, ownToken: cloudToken,
      olivia: { login: 'olivia', name: 'Olivia Müller', email: 'olivia@contoso.test' }, rita: { login: 'rita', name: 'Rita', email: 'rita@contoso.test' }, max: 'max', guarded: ['main', 'develop', 'release/2'],
      gitDir: () => shop.git.dir,
      pulls: () => shop.pullRequests.map((p) => ({ title: p.title, author: p.author.nickname, draft: p.draft, number: p.id })),
    },
    'Bitbucket Data Center': {
      name: 'Bitbucket Data Center', provider: 'bitbucket', baseUrl: dataCenter.baseUrl, fullName: 'LEDGER/books', cloneUrl: `${dataCenter.baseUrl}/scm/ledger/books.git`, application: serverApp, oauth: dataCenter.oauth, ownToken: serverToken,
      olivia: { login: 'olivia', name: 'Olivia Müller', email: 'olivia@contoso.test' }, rita: { login: 'rita', name: 'Rita', email: 'rita@contoso.test' }, max: null, guarded: ['trunk', 'release/2'],
      gitDir: () => ledger.git.dir,
      pulls: () => ledger.pullRequests.map((p) => ({ title: p.title, author: p.author.name, draft: p.draft, number: p.id })),
    },
  }
  const connections: Record<ServerName, object> = {
    GitLab: { provider: 'gitlab', baseUrl: gitlab.baseUrl, label: 'GitLab', token: gitlabToken },
    'Azure DevOps': { provider: 'azure_devops', baseUrl: 'https://dev.azure.com/contoso', label: 'Azure', signIn: { method: 'client_secret', tenant: azure.tenantName, clientId: own.clientId, secret: own.secret } },
    'Bitbucket Cloud': { provider: 'bitbucket', baseUrl: 'https://bitbucket.org/contoso', label: 'Cloud', token: cloudToken },
    'Bitbucket Data Center': { provider: 'bitbucket', baseUrl: `${dataCenter.baseUrl}/projects/LEDGER`, label: 'Server', token: serverToken },
  }
  return {
    net, gitTokens, all, gitlab, azure, cloud, dataCenter, lines, enabled,
    async connect(app, who, orgId, name) {
      const made = await app.call(who, 'POST', `/api/v1/orgs/${orgId}/git/connections`, connections[name], { 'Idempotency-Key': randomUUID() })
      if (made.status !== 201) throw new Error(`the connection to ${name} answered ${made.status} ${made.text}`)
      const repository = (made.body.repositories as Array<{ id: string; fullName: string }>).find((r) => r.fullName === all[name].fullName)
      if (!repository) throw new Error(`${name} listed ${made.text}`)
      return { repositoryId: repository.id, installationId: made.body.installation.id }
    },
    async stop() {
      gitlab.stop()
      await sources.stop()
    },
  }
}

/** The commit of a branch in the repository itself. */
export const branchAt = (server: PeopleServer, branch: string): string | null => {
  const found = git(['rev-parse', '-q', '--verify', `refs/heads/${branch}`], { cwd: server.gitDir() })
  return found.code === 0 ? found.stdout.trim() : null
}
