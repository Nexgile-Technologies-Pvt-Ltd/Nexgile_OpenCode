/**
 * Git credentials of the runner (PLT-15 step 3) without a database or GitHub: the host and API URL as each provider's
 * runner reaches GitHub, the workspace rule that refuses before any token is asked for, and the answer without the
 * GitHub App. The routes against PostgreSQL and the fake GitHub are in test/runner-control.integration.ts.
 */
import { describe, expect, test } from 'bun:test'
import type { Db, OrgTx } from '@nexgile/db'
import { GitCredentialsResponse, type GitHubCredential } from '@nexgile/platform-client/internal'
import { testConfig } from '../../config.ts'
import type { RunnerPrincipal } from '../../http/context.ts'
import { ApiError } from '../../http/errors.ts'
import { createCapturingLogger } from '../../observability/logger.ts'
import { GitHubInstallationUnavailableError, GitHubTokenRefusedError, type InstallationTokenRequest } from '../git/github/tokens.ts'
import { GitHubRequestError } from '../git/github/client.ts'
import { asRunnerReaches, createRunnerDeliveries, gitHostOf } from './deliveries.ts'
import { dockerReachable } from './providers/docker.ts'
import { FakeRunnerProvider } from './providers/fake.ts'
import type { RunnerProvider } from './provider.ts'

const ORG = '0193a000-0000-7000-8000-000000000002'
const WS = '0193a000-0000-7000-8000-000000000003'
const INST = '0193a000-0000-7000-8000-0000000000a1'
const REPOS = [
  { id: '0193a000-0000-7000-8000-0000000000b1', full_name: 'acme-dev/hello-world', installation_id: INST, provider: 'github' },
  { id: '0193a000-0000-7000-8000-0000000000b2', full_name: 'acme-dev/web', installation_id: INST, provider: 'github' },
]
const principal: RunnerPrincipal = { kind: 'runner', runnerInstanceId: '0193a000-0000-7000-8000-000000000004', orgId: ORG, workspaceId: WS, homeWorkspaceId: WS, credentialId: 'c1', credential: 'session' }

function deliveries(options: { webUrl: string; apiUrl: string; provider: RunnerProvider | null; app?: boolean; botFails?: boolean; repositories?: typeof REPOS; refuse?: Record<string, Error> }) {
  const asked: InstallationTokenRequest[] = []
  const tx = {
    orgId: ORG,
    // RPO-17: the condition on uploaded code is put together from fragments
    fragment: () => null,
    sql: () => null,
    named: (name: string) => async () => {
      if (name === 'runners.delivery_workspace') return [{ id: WS }]
      if (name === 'runners.delivery_repositories') return options.repositories ?? REPOS
      throw new Error(`unexpected query ${name}`)
    },
  } as unknown as OrgTx
  const db = { withOrg: async <T>(_org: string, fn: (t: OrgTx) => Promise<T>) => fn(tx) } as unknown as Db
  const base = testConfig()
  const tokens = {
    async installationToken(req: InstallationTokenRequest) {
      asked.push(req)
      const refused = options.refuse?.[req.installationId]
      if (refused) throw refused
      const names = (options.repositories ?? REPOS).filter((r) => req.repositoryIds?.includes(r.id)).map((r) => r.full_name)
      return { token: 'ghs_test0000000000000000000000000000000', expiresAt: '2026-11-29T13:00:00.000Z', repositories: names, permissions: {} }
    },
    forgetInstallation() {},
  }
  const askedBot: string[] = []
  const d = createRunnerDeliveries({
    config: { ...base, github: { ...base.github, webUrl: options.webUrl, apiUrl: options.apiUrl } },
    db,
    auditSink: { record: async () => {} } as never,
    git: () => ({
      tokens: options.app === false ? null : (tokens as never),
      botIdentity: async (token: string) => {
        askedBot.push(token)
        if (options.botFails) throw new GitHubRequestError('app.bot_user', 502, 'GitHub answered 502', true)
        return { login: 'nexgile-dev[bot]', userId: 41, commitName: 'nexgile-dev[bot]', commitEmail: '41+nexgile-dev[bot]@users.noreply.github.com' }
      },
      now: () => Date.parse('2026-11-29T12:00:00.000Z'),
    }),
    keys: {} as never,
    providerOf: () => options.provider,
    now: () => Date.parse('2026-11-29T12:00:00.000Z'),
  })
  const { logger } = createCapturingLogger()
  const meta = { requestId: 'req_1', clientIp: '127.0.0.1', userAgent: null, log: logger }
  return { d, asked, askedBot, meta }
}

describe('gitHostOf', () => {
  test('host with its port when the URL has one, as Git credential helpers send it', () => {
    expect(gitHostOf('http://127.0.0.1:4110')).toBe('127.0.0.1:4110')
    expect(gitHostOf('https://github.com')).toBe('github.com')
    expect(gitHostOf('https://github.com:443/')).toBe('github.com')
    expect(gitHostOf('http://host.docker.internal:4110/api/v3')).toBe('host.docker.internal:4110')
  })
})

describe('git-credentials, per provider', () => {
  test('the fake provider and the fake GitHub: 127.0.0.1:4110, the API on the same host', async () => {
    const { d, meta, asked, askedBot } = deliveries({ webUrl: 'http://127.0.0.1:4110', apiUrl: 'http://127.0.0.1:4110/api/v3', provider: new FakeRunnerProvider() })
    const answer = await d.gitCredentials(principal, {}, meta)
    expect(GitCredentialsResponse.parse(answer)).toEqual(answer)
    expect(answer.credentials).toEqual([
      {
        provider: 'github',
        host: '127.0.0.1:4110',
        apiUrl: 'http://127.0.0.1:4110/api/v3',
        username: 'x-access-token',
        token: 'ghs_test0000000000000000000000000000000',
        expiresAt: '2026-11-29T13:00:00.000Z',
        repositories: ['acme-dev/hello-world', 'acme-dev/web'],
        botLogin: 'nexgile-dev[bot]',
        commitIdentity: { name: 'nexgile-dev[bot]', email: '41+nexgile-dev[bot]@users.noreply.github.com' },
      },
    ])
    expect(asked).toEqual([{ orgId: ORG, installationId: INST, repositoryIds: REPOS.map((r) => r.id), permissionSet: 'runner', purpose: 'runner', runnerInstanceId: principal.runnerInstanceId, requestId: 'req_1' }])
    // who the App's bot is, is asked with the token just made: a GitHub Enterprise Server in private mode tells nobody else
    expect(askedBot).toEqual(['ghs_test0000000000000000000000000000000'])
  })

  test('for less than a runner may have, a token of the smaller set (PRQ-6)', async () => {
    const { d, meta, asked } = deliveries({ webUrl: 'https://github.com', apiUrl: 'https://api.github.com', provider: null })
    await d.gitCredentials(principal, { use: 'read' }, meta)
    await d.gitCredentials(principal, { use: 'talk', repositoryIds: [REPOS[1]!.id] }, meta)
    expect(asked.map((a) => [a.permissionSet, a.purpose, a.repositoryIds])).toEqual([
      ['runner_read', 'runner', REPOS.map((r) => r.id)],
      ['runner_talk', 'runner', [REPOS[1]!.id]],
    ])
  })

  test('github.com: host github.com', async () => {
    const { d, meta } = deliveries({ webUrl: 'https://github.com', apiUrl: 'https://api.github.com', provider: new FakeRunnerProvider() })
    const c = (await d.gitCredentials(principal, {}, meta)).credentials[0] as GitHubCredential
    expect([c.host, c.apiUrl]).toEqual(['github.com', 'https://api.github.com'])
  })

  test('the Docker provider and the same fake GitHub: host.docker.internal:4110, as in the cloneUrl of register', async () => {
    const docker = { reachableFromRunner: (url: string) => dockerReachable(url) } as unknown as RunnerProvider
    const { d, meta } = deliveries({ webUrl: 'http://127.0.0.1:4110', apiUrl: 'http://127.0.0.1:4110/api/v3', provider: docker })
    const c = (await d.gitCredentials(principal, {}, meta)).credentials[0] as GitHubCredential
    expect([c.host, c.apiUrl]).toEqual(['host.docker.internal:4110', 'http://host.docker.internal:4110/api/v3'])
    expect(dockerReachable('http://127.0.0.1:4110/acme-dev/web.git')).toBe('http://host.docker.internal:4110/acme-dev/web.git')
  })
})

describe('git-credentials, refusals', () => {
  test('a repository id that is not the workspace’s is 403 before any token is asked for', async () => {
    const { d, meta, asked } = deliveries({ webUrl: 'https://github.com', apiUrl: 'https://api.github.com', provider: null })
    for (const ids of [['0193a000-0000-7000-8000-0000000000ff'], [REPOS[0]!.id, '0193a000-0000-7000-8000-0000000000ff'], ["' or 1=1 --"]]) {
      const err = await d.gitCredentials(principal, { repositoryIds: ids }, meta).catch((e: unknown) => e)
      expect(err).toBeInstanceOf(ApiError)
      expect([(err as ApiError).code, (err as ApiError).details]).toEqual(['forbidden', { reason: 'repository_not_in_workspace' }])
    }
    expect(asked).toEqual([])
  })

  test('a subset by id (any case) asks for those only', async () => {
    const { d, meta, asked } = deliveries({ webUrl: 'https://github.com', apiUrl: 'https://api.github.com', provider: null })
    await d.gitCredentials(principal, { repositoryIds: [REPOS[1]!.id.toUpperCase(), REPOS[1]!.id] }, meta)
    expect(asked.map((a) => a.repositoryIds)).toEqual([[REPOS[1]!.id]])
  })

  test('GitHub down while the bot identity is read: 503 github_unavailable with Retry-After, and no token handed out', async () => {
    const { d, meta } = deliveries({ webUrl: 'https://github.com', apiUrl: 'https://api.github.com', provider: null, botFails: true })
    const err = await d.gitCredentials(principal, {}, meta).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(ApiError)
    expect([(err as ApiError).code, ((err as ApiError).details as { reason?: string }).reason]).toEqual(['unavailable', 'github_unavailable'])
    expect(JSON.stringify(err)).not.toContain('ghs_')
  })

  test('without the GitHub App: 503 github_app_not_configured', async () => {
    const { d, meta } = deliveries({ webUrl: 'https://github.com', apiUrl: 'https://api.github.com', provider: null, app: false })
    const err = await d.gitCredentials(principal, {}, meta).catch((e: unknown) => e)
    expect([(err as ApiError).code, (err as ApiError).details]).toEqual(['unavailable', { reason: 'github_app_not_configured' }])
  })
})

describe("a Git connection's entry as the runner reaches its server", () => {
  const entry = { provider: 'gitlab' as const, host: 'localhost:4111', username: 'oauth2', token: 'made-up', expiresAt: null, repositories: ['acme/shop'], baseUrl: 'https://localhost:4111/git/' }

  test("the made-up GitLab of the Docker stack: Docker's name for the host, and the address its merge requests are named by", () => {
    expect(asRunnerReaches(entry, dockerReachable)).toEqual({ ...entry, host: 'host.docker.internal:4111', baseUrl: 'https://host.docker.internal:4111/git', webUrl: 'https://localhost:4111/git' })
  })

  test('a server the runner reaches at its own address, and one behind a relay, keep what they have', () => {
    const own = { ...entry, host: 'gitlab.example.test', baseUrl: 'https://gitlab.example.test' }
    expect(asRunnerReaches(own, dockerReachable)).toEqual(own)
    const relayed = { ...entry, webUrl: 'https://git.depot.test' }
    expect(asRunnerReaches(relayed, dockerReachable).webUrl).toBe('https://git.depot.test')
    const { baseUrl: _none, ...github } = entry
    expect(asRunnerReaches(github, dockerReachable)).toEqual(github)
  })
})

describe('git-credentials, repositories of two GitHub accounts (RPO-5.1)', () => {
  const OTHER = '0193a000-0000-7000-8000-0000000000a2'
  const both = [...REPOS, { id: '0193a000-0000-7000-8000-0000000000b3', full_name: 'acme-labs/api', installation_id: OTHER, provider: 'github' }]
  const github = { webUrl: 'https://github.com', apiUrl: 'https://api.github.com', provider: null, repositories: both }
  const names = (answer: GitCredentialsResponse) => answer.credentials.map((c) => c.repositories)

  test('one entry for each installation, each with its own repositories', async () => {
    const { d, meta, asked } = deliveries(github)
    expect(names(await d.gitCredentials(principal, {}, meta))).toEqual([['acme-dev/hello-world', 'acme-dev/web'], ['acme-labs/api']])
    expect(asked.map((a) => a.installationId)).toEqual([INST, OTHER])
  })

  test('an account that suspended the App, or refuses the token, does not stop the other one', async () => {
    for (const refusal of [new GitHubInstallationUnavailableError('suspended'), new GitHubTokenRefusedError('installation_not_found', 'GitHub does not know the installation')]) {
      const { d, meta } = deliveries({ ...github, refuse: { [INST]: refusal } })
      expect(names(await d.gitCredentials(principal, {}, meta))).toEqual([['acme-labs/api']])
    }
  })

  test('no account gives a token: the refusal, as with one account', async () => {
    const suspended = new GitHubInstallationUnavailableError('suspended')
    const { d, meta } = deliveries({ ...github, refuse: { [INST]: suspended, [OTHER]: suspended } })
    const err = (await d.gitCredentials(principal, {}, meta).catch((e: unknown) => e)) as ApiError
    expect([err.code, err.details]).toEqual(['conflict', { reason: 'installation_suspended' }])
  })

  test('GitHub down for one of them: the whole answer is 503, to be asked for again', async () => {
    const { d, meta } = deliveries({ ...github, refuse: { [OTHER]: new GitHubRequestError('app.installation_token', 502, 'GitHub answered 502', true) } })
    const err = (await d.gitCredentials(principal, {}, meta).catch((e: unknown) => e)) as ApiError
    expect([err.code, (err.details as { reason?: string }).reason]).toEqual(['unavailable', 'github_unavailable'])
  })
})
