/**
 * The Git hosts as SPC-13's `GitHostClient`, each over its fake with a real repository, for tests that run the same cases on
 * all of them (RPO-3.2): GitHub (OPS-01's fake), GitLab (PLT-06's), Azure DevOps (RPO-3.1's) and both of Bitbucket (RPO-4's). `git` is
 * the repository itself, so a case writes and looks the same way whatever the host.
 */
import { randomBytes, randomUUID } from 'node:crypto'
import { signAppJwt } from '../../../../infra/dev/fake-github/keys.ts'
import { bareRepoPath } from '../../../../infra/dev/fake-github/repos.ts'
import { startFakeGitHub } from '../../../../infra/dev/fake-github/server.ts'
import { AzureDevOpsApi, type AzureApiOptions } from '../../src/modules/git/azure-devops/api.ts'
import { createAzureShared } from '../../src/modules/git/azure-devops/connection.ts'
import { repositoryAddress } from '../../src/modules/git/azure-devops/organisation.ts'
import { BitbucketApi, createBitbucketShared, type BitbucketApiOptions } from '../../src/modules/git/bitbucket/api.ts'
import { GitHubClient } from '../../src/modules/git/github/client.ts'
import { AzureDevOpsHostClient } from '../../src/specs/repo-sync/azure-host-client.ts'
import { BitbucketCloudHostClient } from '../../src/specs/repo-sync/bitbucket-cloud-client.ts'
import type { BitbucketClientOptions } from '../../src/specs/repo-sync/bitbucket-host-client.ts'
import { BitbucketServerHostClient } from '../../src/specs/repo-sync/bitbucket-server-client.ts'
import { GitHubHostClient, type GitHostClient, type RepoRef } from '../../src/specs/repo-sync/git-host.ts'
import { GitLabHostClient } from '../../src/specs/repo-sync/gitlab-host-client.ts'
import { createFakeAzureDevOps, DEVOPS_HOST, ENTITLEMENTS_HOST, LOGIN_HOST, type FakeAzureDevOps, type FakeAzureOrganisation, type FakeAzureRepository } from '../fakes/fake-azure-devops.ts'
import { API_HOST, createFakeBitbucketCloud, WEB_HOST, type FakeBitbucketCloud, type FakeBitbucketRepository, type FakeBitbucketToken } from '../fakes/fake-bitbucket-cloud.ts'
import { createFakeBitbucketServer, type FakeBitbucketServer, type FakeServerRepository, type FakeServerToken } from '../fakes/fake-bitbucket-server.ts'
import { createFakeGitLab, type FakeGitLab } from '../fakes/fake-gitlab.ts'
import { createFakeNetwork, type FakeNetwork } from '../fakes/fake-network.ts'
import { FakeGitRepository } from '../fakes/git-repository.ts'
import { serveSources, type SourceServer } from '../fakes/source-server.ts'
import { testFixtures } from './github-world.ts'

const PUBLIC = ['93.184.215.14']

/** What a case sees of a host. */
export interface HostUnderTest {
  name: string
  host: GitHostClient
  ref: RepoRef
  git: FakeGitRepository
  /** The pull request as the host keeps it. */
  pullRequest(number: number): Promise<{ title: string; body: string; head: string; base: string }>
  /** The place of a pull request on the host's site. */
  pullRequestUrl: RegExp
  stop(): Promise<void> | void
}

export interface GitHubUnderTest extends HostUnderTest {
  apiUrl: string
  repository: string
  client: GitHubClient
  /** An installation token that writes. */
  token: string
  fake: Awaited<ReturnType<typeof startFakeGitHub>>
}

export async function githubUnderTest(): Promise<GitHubUnderTest> {
  const fixtures = testFixtures()
  const fullName = 'octo-org/alpha'
  const fake = await startFakeGitHub({ port: 0, fixtures: { ...fixtures, repositories: fixtures.repositories.filter((r) => r.fullName.startsWith('octo-org/')), installations: fixtures.installations.filter((i) => i.id === 42) } })
  const jwt = signAppJwt(fake.privateKeyPem, { iss: fake.appId }, Math.floor(Date.now() / 1000))
  const { token } = (await (await fetch(`${fake.apiUrl}/app/installations/42/access_tokens`, { method: 'POST', headers: { authorization: `Bearer ${jwt}` } })).json()) as { token: string }
  // the made-up GitHub asks a real Git about each pull request of a list, and that takes long beside other tests
  const client = new GitHubClient({ apiUrl: fake.apiUrl, webUrl: fake.webUrl, timeoutMs: 60_000 })
  return {
    name: 'GitHub',
    host: new GitHubHostClient(client, async () => token, 'installation'),
    ref: { orgId: 'org', repositoryId: 'repository', owner: 'octo-org', name: 'alpha' },
    git: new FakeGitRepository(bareRepoPath(fake.gitRoot, fullName)),
    async pullRequest(number) {
      const { data } = await client.request<{ title: string; body: string; head: { ref: string }; base: { ref: string } }>({ endpoint: 'pulls.get', path: `/repos/${fullName}/pulls/${number}`, auth: { kind: 'token', token }, rateLimitKey: 'installation' })
      return { title: data.title, body: data.body, head: data.head.ref, base: data.base.ref }
    },
    pullRequestUrl: /\/octo-org\/alpha\/pull\/\d+$/,
    stop: () => fake.stop(),
    apiUrl: fake.apiUrl,
    repository: fullName,
    client,
    token,
    fake,
  }
}

export interface GitLabUnderTest extends HostUnderTest {
  host: GitLabHostClient
  fake: FakeGitLab
  net: FakeNetwork
  projectId: number
  /** A person merges a merge request, as one commit with `squash`. */
  merge(number: number, squash?: boolean): Promise<void>
  close(number: number): void
}

export async function gitlabUnderTest(): Promise<GitLabUnderTest> {
  const projectId = 7001
  const fake = createFakeGitLab({ baseUrl: 'https://gitlab.test' })
  const net = createFakeNetwork()
  net.route('gitlab.test', { addresses: PUBLIC, port: fake.port })
  fake.addGroup({ id: 77, fullPath: 'acme' })
  fake.addProject({ id: projectId, path: 'specs', groupId: 77 })
  fake.seedRepository(projectId)
  const token = `glpat-${randomBytes(15).toString('base64url')}`
  const scopes = ['api', 'read_repository', 'write_repository']
  fake.addToken(token, { kind: 'project', targetId: projectId, scopes })
  const rules = { resolve: net.resolve, fetch: net.fetch }
  return {
    name: 'GitLab',
    host: new GitLabHostClient(async () => ({ baseUrl: 'https://gitlab.test', projectId, token, scopes }), rules),
    ref: { orgId: 'org', repositoryId: 'repository', owner: 'acme', name: 'specs' },
    git: new FakeGitRepository(fake.repositoryPath(projectId)),
    async pullRequest(number) {
      const res = await net.fetch(`https://gitlab.test/api/v4/projects/${projectId}/merge_requests/${number}`, { headers: { 'private-token': token } })
      const mr = (await res.json()) as { title: string; description: string; source_branch: string; target_branch: string }
      return { title: mr.title, body: mr.description, head: mr.source_branch, base: mr.target_branch }
    },
    pullRequestUrl: /\/acme\/specs\/-\/merge_requests\/\d+$/,
    stop: () => fake.stop(),
    fake,
    net,
    projectId,
    async merge(number, squash = false) {
      const res = await net.fetch(`https://gitlab.test/api/v4/projects/${projectId}/merge_requests/${number}/merge`, { method: 'PUT', headers: { 'private-token': token, 'content-type': 'application/json' }, body: JSON.stringify({ squash }) })
      if (!res.ok) throw new Error(`the merge answered ${res.status}: ${await res.text()}`)
    },
    close(number) {
      fake.mergeRequest(projectId, number).state = 'closed'
    },
  }
}

export interface AzureUnderTest extends HostUnderTest {
  host: AzureDevOpsHostClient
  fake: FakeAzureDevOps
  organisation: FakeAzureOrganisation
  repository: FakeAzureRepository
  server: SourceServer
  net: FakeNetwork
  /** The service principal that signs in. */
  clientId: string
  /** Another client for the repository, for example with a personal access token or less patience. */
  client(options?: { token?: string; patienceMs?: number; maxTreeBytes?: number }): AzureDevOpsHostClient
  /** The requests to Azure DevOps since the last call, `GET /_apis/…` with the query. */
  asked(): string[]
}

/** Names with a space, an ampersand and letters of another language: a request names the repository by its id. */
export async function azureUnderTest(options: { now?: () => number } = {}): Promise<AzureUnderTest> {
  const now = options.now ?? Date.now
  const fake = createFakeAzureDevOps({ now })
  const server = await serveSources([fake], { now })
  const net = createFakeNetwork()
  for (const host of [DEVOPS_HOST, ENTITLEMENTS_HOST, LOGIN_HOST]) net.route(host, { addresses: PUBLIC, port: server.port })
  const organisation = fake.organisation('contoso')
  const project = 'Rückgaben & Zahlung'
  organisation.project(project)
  const repository = organisation.repository(project, 'Order service')
  const clientId = randomUUID()
  const secret = `made-up-${randomBytes(12).toString('base64url')}`
  fake.app({ clientId, secret })
  organisation.user(clientId, { projects: { [project]: 'contributor' } })
  repository.write('main', { 'README.md': '# A fake repository\n' })
  const shared = createAzureShared(now)
  const { url } = repositoryAddress('contoso', { project, name: repository.name })
  const client = (o: { token?: string; patienceMs?: number; maxTreeBytes?: number } = {}) => {
    const credential: AzureApiOptions['credential'] = o.token === undefined ? { tenant: fake.tenantName, clientId, proof: { secret } } : { token: o.token }
    const api = new AzureDevOpsApi({ organisation: 'contoso', credential, shared, rules: { resolve: net.resolve, fetch: net.fetch }, now, ...(o.patienceMs === undefined ? {} : { patienceMs: o.patienceMs }) })
    return new AzureDevOpsHostClient(async () => ({ api, repositoryId: repository.id, webUrl: url }), { ...(o.maxTreeBytes ? { maxTreeBytes: o.maxTreeBytes } : {}) })
  }
  let read = 0
  return {
    name: 'Azure DevOps',
    host: client(),
    ref: { orgId: 'org', repositoryId: 'repository', owner: 'contoso', name: `${project}/Order service` },
    git: repository.git,
    async pullRequest(number) {
      const pr = repository.pullRequests.find((p) => p.id === number)!
      return { title: pr.title, body: pr.description, head: pr.source, base: pr.target }
    },
    pullRequestUrl: /^https:\/\/dev\.azure\.com\/contoso\/R%C3%BCckgaben%20%26%20Zahlung\/_git\/Order%20service\/pullrequest\/\d+$/,
    stop: () => server.stop(),
    fake,
    organisation,
    repository,
    server,
    net,
    clientId,
    client,
    asked() {
      const part = server.seen.slice(read)
      read = server.seen.length
      return part.filter((r) => r.host === DEVOPS_HOST).map((r) => `${r.method} ${r.path}`)
    },
  }
}

export interface BitbucketUnderTest extends HostUnderTest {
  host: BitbucketCloudHostClient
  fake: FakeBitbucketCloud
  repository: FakeBitbucketRepository
  server: SourceServer
  net: FakeNetwork
  /** Another client for the repository: with another token (made here when `scopes` are given), or less patience. */
  client(options?: BitbucketClientOptions & { token?: string; scopes?: string[]; kind?: FakeBitbucketToken['kind']; patience?: BitbucketApiOptions['patience'] }): BitbucketCloudHostClient
  /** The requests since the last call, `GET /2.0/…` with the query, and those of Git by their last part. */
  asked(): string[]
  /** How long the clients waited so far, in milliseconds. */
  readonly slept: number[]
}

export async function bitbucketUnderTest(options: { now?: () => number } = {}): Promise<BitbucketUnderTest> {
  const now = options.now ?? Date.now
  const fake = createFakeBitbucketCloud({ now })
  const server = await serveSources([fake], { now })
  const net = createFakeNetwork()
  for (const host of [API_HOST, WEB_HOST]) net.route(host, { addresses: PUBLIC, port: server.port })
  const repository = fake.workspace('contoso').repository('order-service')
  repository.write('main', { 'README.md': '# A fake repository\n' })
  const slept: number[] = []
  const shared = { ...createBitbucketShared(), sleep: async (ms: number) => void slept.push(ms) }
  const newToken = (scopes: string[], kind: FakeBitbucketToken['kind'] = 'repository') => {
    const value = `ATCTT3xFfGN0${randomBytes(18).toString('base64url')}`
    fake.token(value, { kind, target: kind === 'repository' ? repository.fullName : 'contoso', scopes })
    return value
  }
  const standard = newToken(['repository:write', 'pullrequest:write'])
  const client = ({ token, scopes, kind, patience, ...o }: Parameters<BitbucketUnderTest['client']>[0] = {}) => {
    const api = new BitbucketApi({ product: 'cloud', baseUrl: 'https://bitbucket.org/contoso', token: token ?? (scopes ? newToken(scopes, kind) : standard), shared, rules: { resolve: net.resolve, fetch: net.fetch }, now, ...(patience ? { patience } : {}) })
    return new BitbucketCloudHostClient(async () => ({ api, address: `contoso/{${repository.id}}`, cloneUrl: `https://${WEB_HOST}/${repository.fullName}.git`, webUrl: `https://${WEB_HOST}/${repository.fullName}` }), o)
  }
  let read = 0
  return {
    name: 'Bitbucket Cloud',
    host: client(),
    ref: { orgId: 'org', repositoryId: 'repository', owner: 'contoso', name: 'order-service' },
    git: repository.git,
    async pullRequest(number) {
      const pr = repository.pullRequests.find((p) => p.id === number)!
      return { title: pr.title, body: pr.description, head: pr.source, base: pr.destination }
    },
    pullRequestUrl: /^https:\/\/bitbucket\.org\/contoso\/order-service\/pull-requests\/\d+$/,
    stop: () => server.stop(),
    fake,
    repository,
    server,
    net,
    client,
    asked() {
      const part = server.seen.slice(read)
      read = server.seen.length
      return part.map((r) => `${r.method} ${r.host === WEB_HOST ? r.path.split('/').at(-1) : r.path}`)
    },
    slept,
  }
}

export interface BitbucketServerUnderTest extends HostUnderTest {
  host: BitbucketServerHostClient
  fake: FakeBitbucketServer
  repository: FakeServerRepository
  server: SourceServer
  net: FakeNetwork
  /** Another client for the repository: with a token of another kind or permission, or with less patience. */
  client(options?: BitbucketClientOptions & { token?: string; kind?: FakeServerToken['kind']; permission?: FakeServerToken['permission']; patience?: BitbucketApiOptions['patience'] }): BitbucketServerHostClient
  /** The requests since the last call, `GET /…` below the REST API with the query, and those of Git by their last part. */
  asked(): string[]
  readonly slept: number[]
}

/** A server below a path of its host, with a person's own project beside the others. */
export async function bitbucketServerUnderTest(options: { now?: () => number } = {}): Promise<BitbucketServerUnderTest> {
  const now = options.now ?? Date.now
  const fake = createFakeBitbucketServer({ basePath: '/git', now })
  const server = await serveSources([fake], { now })
  const net = createFakeNetwork()
  const { host } = new URL(fake.baseUrl)
  net.route(host, { addresses: PUBLIC, port: server.port })
  const repository = fake.repository('SHOP/order-service')
  repository.write('main', { 'README.md': '# A fake repository\n' })
  const slept: number[] = []
  const shared = { ...createBitbucketShared(), sleep: async (ms: number) => void slept.push(ms) }
  const client = ({ token, kind = 'repository', permission = 'write', patience, ...o }: Parameters<BitbucketServerUnderTest['client']>[0] = {}) => {
    const value = token ?? `made-up-${randomBytes(18).toString('base64url')}`
    if (token === undefined) fake.token(value, { kind, target: kind === 'repository' ? repository.fullName : 'SHOP', permission })
    const api = new BitbucketApi({ product: 'data_center', baseUrl: fake.baseUrl, token: value, shared, rules: { resolve: net.resolve, fetch: net.fetch }, now, ...(patience ? { patience } : {}) })
    return new BitbucketServerHostClient(async () => ({ api, address: repository.fullName, cloneUrl: `${fake.baseUrl}/scm/shop/order-service.git`, webUrl: `${fake.baseUrl}/projects/SHOP/repos/order-service` }), o)
  }
  let read = 0
  return {
    name: 'Bitbucket Data Center',
    host: client(),
    ref: { orgId: 'org', repositoryId: 'repository', owner: 'SHOP', name: 'order-service' },
    git: repository.git,
    async pullRequest(number) {
      const pr = repository.pullRequests.find((p) => p.id === number)!
      return { title: pr.title, body: pr.description, head: pr.source, base: pr.target }
    },
    pullRequestUrl: /^https:\/\/bitbucket\.contoso\.test\/git\/projects\/SHOP\/repos\/order-service\/pull-requests\/\d+$/,
    stop: () => server.stop(),
    fake,
    repository,
    server,
    net,
    client,
    asked() {
      const part = server.seen.slice(read)
      read = server.seen.length
      return part.map((r) => `${r.method} ${r.path.includes('/scm/') ? r.path.split('/').at(-1) : r.path.replace('/git/rest', '')}`)
    },
    slept,
  }
}
