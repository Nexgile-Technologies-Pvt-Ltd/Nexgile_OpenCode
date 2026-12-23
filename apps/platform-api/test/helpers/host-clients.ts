/**
 * The Git hosts as SPC-13's `GitHostClient`, each over its fake with a real repository, for tests that run the same cases on
 * all of them (RPO-3.2): GitHub (OPS-01's fake), GitLab (PLT-06's) and Azure DevOps (RPO-3.1's). `git` is the repository itself,
 * so a case writes and looks the same way whatever the host.
 */
import { randomBytes, randomUUID } from 'node:crypto'
import { signAppJwt } from '../../../../infra/dev/fake-github/keys.ts'
import { bareRepoPath } from '../../../../infra/dev/fake-github/repos.ts'
import { startFakeGitHub } from '../../../../infra/dev/fake-github/server.ts'
import { AzureDevOpsApi, type AzureApiOptions } from '../../src/modules/git/azure-devops/api.ts'
import { createAzureShared } from '../../src/modules/git/azure-devops/connection.ts'
import { repositoryAddress } from '../../src/modules/git/azure-devops/organisation.ts'
import { GitHubClient } from '../../src/modules/git/github/client.ts'
import { AzureDevOpsHostClient } from '../../src/specs/repo-sync/azure-host-client.ts'
import { GitHubHostClient, type GitHostClient, type RepoRef } from '../../src/specs/repo-sync/git-host.ts'
import { GitLabHostClient } from '../../src/specs/repo-sync/gitlab-host-client.ts'
import { createFakeAzureDevOps, DEVOPS_HOST, ENTITLEMENTS_HOST, LOGIN_HOST, type FakeAzureDevOps, type FakeAzureOrganisation, type FakeAzureRepository } from '../fakes/fake-azure-devops.ts'
import { createFakeGitLab } from '../fakes/fake-gitlab.ts'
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

export async function githubUnderTest(): Promise<HostUnderTest> {
  const fixtures = testFixtures()
  const fullName = 'octo-org/alpha'
  const fake = await startFakeGitHub({ port: 0, fixtures: { ...fixtures, repositories: fixtures.repositories.filter((r) => r.fullName.startsWith('octo-org/')), installations: fixtures.installations.filter((i) => i.id === 42) } })
  const jwt = signAppJwt(fake.privateKeyPem, { iss: fake.appId }, Math.floor(Date.now() / 1000))
  const { token } = (await (await fetch(`${fake.apiUrl}/app/installations/42/access_tokens`, { method: 'POST', headers: { authorization: `Bearer ${jwt}` } })).json()) as { token: string }
  const client = new GitHubClient({ apiUrl: fake.apiUrl, webUrl: fake.webUrl })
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
  }
}

export async function gitlabUnderTest(): Promise<HostUnderTest> {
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
