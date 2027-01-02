/**
 * RUN-19's checkouts of GitLab and generic repositories, against PLT-06's fake GitLab (real smart HTTP over bare
 * repositories) through the real credential socket and `git-credential-nexgile`: validation of provider entries;
 * a project in a subgroup under a GitLab installed at a sub-path cloned with no token in `.git/config` and with the
 * connection's bot as its commit identity, then fetched; the GitHub broker never asked for it; a connection PLT-06
 * marked invalid and a repository with no token fail without running Git; a token GitLab refuses is `auth_failed` and
 * makes the next lookup read the tokens again (a replaced token then works); the network gateway's refusal is named;
 * a GitLab and a GitHub repository with the same name are kept apart, also across a restart. RPO-3.3: the entries of Azure
 * DevOps, whose clone and push `test/azure-devops.integration.test.ts` runs.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import net from 'node:net'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import type { GitCredentialsResponse, RunnerRepository } from '@nexgile/platform-client/internal'
import { startFakeGitLab, type FakeGitLab } from '../../../../platform-api/test/fakes/fake-gitlab.ts'
import { lineIn, shortFolder } from '../../__tests__/helpers/line-in.ts'
import { clearSecretValues, setLogWriters } from '../../log.ts'
import type { PlatformApi } from '../../platform-api.ts'
import { Checkouts, classifyGitError, repositoryKey, validateRepository } from '../../github/checkouts.ts'
import { startCredentialSocket, type CredentialSocket } from '../../github/credential-socket.ts'
import { egressRefusal } from '../../github/egress-probe.ts'
import { readGitHubHost, type GitHubHost } from '../../github/host.ts'
import { GitHostTokens } from '../host-tokens.ts'

const HELPERS = resolve(import.meta.dir, '../../../../../infra/runner/bin')
const hostOf = (url: string): GitHubHost => readGitHubHost(n => ({ GITHUB_API_URL: url, GITHUB_WEB_URL: url } as Record<string, string>)[n], 'test', []).github
const GITHUB = 'http://127.0.0.1:4110'
const PLT06_INVALID = (host: string) => `The access token of the Git connection to ${host} is not valid: an owner or admin must replace it.`

/** A token as GitLab's tests build one (made here, never a real one). */
const token = (tag: string) => ['gl', 'test', tag, 'x'.repeat(20)].join('-')
const TOKEN_A = token('a')
const TOKEN_B = token('b')

let gl: FakeGitLab
let dir: string
let socket: CredentialSocket
let env: NodeJS.ProcessEnv
let hostTokens: GitHostTokens
let answer: GitCredentialsResponse
let platformCalls = 0
let brokerCalls = 0
const lines: string[] = []
let restore: () => void

const glHost = () => new URL(gl.baseUrl).host
const credential = (tok: string, repositories: string[]) => ({ provider: 'gitlab' as const, host: glHost(), username: 'nexgile', token: tok, expiresAt: null, repositories, baseUrl: gl.baseUrl, scopes: ['api', 'read_repository', 'write_repository'] })

beforeAll(async () => {
  gl = startFakeGitLab({ pathPrefix: 'gitlab' })
  gl.addGroup({ id: 10, fullPath: 'acme' })
  gl.addGroup({ id: 11, fullPath: 'acme/platform', parentId: 10 })
  gl.addProject({ id: 1, path: 'api', groupId: 11, defaultBranch: 'main' })
  gl.addProject({ id: 2, path: 'hello-world', groupId: 10, defaultBranch: 'main' })
  gl.seedRepository(1, { 'README.md': '# api\n', 'src/index.ts': 'export const answer = 42\n' })
  gl.seedRepository(2)
  gl.addToken(TOKEN_A, { kind: 'group', targetId: 10, scopes: ['api', 'read_repository', 'write_repository'] })
  dir = mkdtempSync(join(tmpdir(), 'checkouts-gitlab-'))
  mkdirSync(join(dir, 'home'))
  answer = { credentials: [credential(TOKEN_A, ['acme/platform/api', 'acme/hello-world'])] }
  const api: PlatformApi = {
    baseUrl: 'http://platform.test',
    async call(req) {
      platformCalls++
      return (req.schema ? req.schema.parse(answer) : answer) as never
    },
  }
  hostTokens = new GitHostTokens({ api, sessionToken: () => 'nrs_x', allowHttp: true })
  const broker = {
    async get() {
      brokerCalls++
      throw new Error('the GitHub broker is not asked for a GitLab repository')
    },
    allows: () => false,
    refused: () => false,
  }
  const sock = lineIn(shortFolder('cogl-'), 'git.sock')
  socket = await startCredentialSocket({ path: sock, broker, host: hostOf(GITHUB), allowHttp: true, hostTokens })
  env = { ...process.env, HOME: join(dir, 'home'), NEXGILE_GIT_CREDENTIAL_SOCKET: sock, GIT_CONFIG_NOSYSTEM: '1', http_proxy: '', HTTP_PROXY: '', https_proxy: '', HTTPS_PROXY: '' }
}, 60_000)

afterAll(async () => {
  await socket?.close()
  gl?.stop()
  rmSync(dir, { recursive: true, force: true })
})

beforeEach(() => {
  lines.length = 0
  brokerCalls = 0
  restore = setLogWriters({ info: l => lines.push(l), warn: l => lines.push(l), error: l => lines.push(l) })
})
afterEach(() => {
  restore()
  clearSecretValues()
})

const glRepo = (fullName: string, root: string, over: Partial<RunnerRepository> = {}): RunnerRepository => ({
  id: `gl-${fullName}`,
  fullName,
  cloneUrl: `${gl.baseUrl}/${fullName}.git`,
  defaultBranch: 'main',
  mountPath: join(root, fullName),
  provider: 'gitlab',
  ...over,
})

function make(root: string, over: Partial<ConstructorParameters<typeof Checkouts>[0]> = {}) {
  const connectedHosts: Array<Array<{ host: string; fullName: string }>> = []
  const checkouts = new Checkouts({
    workspaceRoot: root,
    runnerId: 'runner-1',
    host: hostOf(GITHUB),
    broker: { get: async () => { brokerCalls++; throw new Error('no GitHub here') }, current: () => null } as never,
    stateFile: join(dir, `${basename(dirname(root))}-state.json`),
    helpersDir: HELPERS,
    allowHttp: true,
    env: () => env,
    hostTokens,
    identityFor: async repo => ({ name: 'nexgile', email: `group_10_bot@noreply.${new URL(repo.cloneUrl).hostname}` }),
    onConnectedHosts: repos => {
      connectedHosts.push(repos)
      hostTokens.setConnected(repos)
    },
    ...over,
  })
  return { checkouts, connectedHosts }
}

const freshRoot = (name: string) => {
  const root = join(dir, name, 'workspace')
  mkdirSync(root, { recursive: true })
  return root
}

const gitIn = (cwd: string, args: string[]) => execFileSync('git', args, { cwd, env: { ...env, GIT_DIR: undefined }, encoding: 'utf8' }).trim()

describe('validateRepository: GitLab and generic entries', () => {
  const root = '/data/workspace'
  const opts = { workspaceRoot: root, host: hostOf(GITHUB) }
  const base: RunnerRepository = { id: 'r', fullName: 'acme/platform/api', cloneUrl: 'https://gitlab.example.com/gitlab/acme/platform/api.git', defaultBranch: 'main', mountPath: '/data/workspace/acme/platform/api', provider: 'gitlab' }

  test('a project in a subgroup, under a sub-path, on any HTTPS host passes; a generic repository is its whole path', () => {
    expect(validateRepository(base, opts)).toBeNull()
    expect(validateRepository({ ...base, cloneUrl: 'https://gitlab.example.com/ACME/Platform/API.git' }, opts)).toBeNull()
    expect(validateRepository({ ...base, cloneUrl: 'http://127.0.0.1:4111/acme/platform/api.git' }, { ...opts, allowHttp: true })).toBeNull()
    expect(validateRepository({ ...base, provider: 'generic', fullName: 'scm/tools', cloneUrl: 'https://git.example.org/scm/tools.git', mountPath: '/data/workspace/scm/tools' }, opts)).toBeNull()
    expect(validateRepository({ ...base, provider: 'generic', fullName: 'tools', cloneUrl: 'https://git.example.org/tools', mountPath: '/data/workspace/tools' }, opts)).toBeNull()
    // or what follows the path of its connection: the platform's imported databases (DBR-1.2)
    const imported = { ...base, provider: 'generic' as const, readOnlyCopy: true, fullName: 'database/shop', cloneUrl: 'https://app.example.com/api/v1/git/database/shop.git', mountPath: '/data/workspace/database/shop' }
    expect(validateRepository(imported, opts)).toBeNull()
    expect(validateRepository({ ...imported, cloneUrl: 'https://app.example.com/api/v1/git/xdatabase/shop.git' }, opts)).toContain('own URL')
    expect(validateRepository({ ...imported, cloneUrl: 'https://app.example.com/api/v1/git/database/Shop.git' }, opts)).toContain('own URL')
  })

  test('refuses names, URLs and hosts it cannot trust', () => {
    const bad: Array<[Partial<RunnerRepository>, string]> = [
      [{ fullName: 'api' }, 'not a GitLab project path'],
      [{ fullName: 'acme/../config' }, 'names . or ..'],
      [{ fullName: 'acme/platform/api ' }, 'GitLab project path'],
      [{ fullName: `${'g/'.repeat(23)}p` }, 'GitLab project path'],
      [{ cloneUrl: 'http://gitlab.example.com/gitlab/acme/platform/api.git' }, 'not HTTPS'],
      [{ cloneUrl: 'ssh://git@gitlab.example.com/acme/platform/api.git' }, 'user name'],
      [{ cloneUrl: 'ssh://gitlab.example.com/acme/platform/api.git' }, 'not HTTPS'],
      [{ cloneUrl: 'file:///data/config/acme/platform/api.git' }, 'not HTTPS'],
      [{ cloneUrl: `${GITHUB}/acme/platform/api.git` }, 'not HTTPS'],
      [{ cloneUrl: 'https://u:p@gitlab.example.com/acme/platform/api.git' }, 'user name'],
      [{ cloneUrl: 'https://gitlab.example.com/acme/platform/web.git' }, 'own URL'],
      [{ cloneUrl: 'https://gitlab.example.com/acme/platform%2Fapi.git' }, 'own URL'],
      [{ cloneUrl: 'https://gitlab.example.com/x/../acme/platform/api.git' }, 'own URL'],
      [{ cloneUrl: 'https://gitlab.example.com/acme//platform/api.git' }, 'own URL'],
      [{ mountPath: '/data/config/acme/platform/api' }, 'outside'],
    ]
    for (const [over, why] of bad) expect(validateRepository({ ...base, ...over }, opts)).toContain(why)
    // GitHub's host never serves a GitLab entry, even over HTTPS
    expect(validateRepository({ ...base, cloneUrl: 'https://github.com/acme/platform/api.git' }, { workspaceRoot: root, host: hostOf('https://github.com') })).toContain('GITHUB_WEB_URL')
    // A generic server's name is its exact path
    expect(validateRepository({ ...base, provider: 'generic', fullName: 'scm/Tools', cloneUrl: 'https://git.example.org/scm/tools.git' }, opts)).toContain('own URL')
  })

  test("RPO-3.3: a repository of Azure DevOps: its three names with spaces and umlauts, its own clone address, in any case", () => {
    const azure: RunnerRepository = { id: 'az', fullName: 'contoso/Rückgaben & Zahlung/Web Shop', cloneUrl: 'https://dev.azure.com/contoso/R%C3%BCckgaben%20%26%20Zahlung/_git/Web%20Shop', defaultBranch: 'main', mountPath: '/data/workspace/contoso/Rückgaben & Zahlung/Web Shop', provider: 'azure_devops' }
    expect(validateRepository(azure, opts)).toBeNull()
    expect(validateRepository({ ...azure, cloneUrl: azure.cloneUrl.replace('contoso', 'Contoso') }, opts)).toBeNull()
    expect(validateRepository({ ...azure, fullName: 'contoso/Tools/Tools', cloneUrl: 'https://dev.azure.com/contoso/_git/Tools', mountPath: '/data/workspace/contoso/Tools/Tools' }, opts)).toBeNull()
    expect(repositoryKey(azure)).toBe('azure_devops:dev.azure.com/contoso/rückgaben & zahlung/web shop')
    const own = 'own URL'
    const bad: Array<[Partial<RunnerRepository>, string]> = [
      [{ fullName: 'contoso/web' }, 'Azure DevOps organisation, project and repository'],
      [{ fullName: 'contoso/../web' }, 'Azure DevOps organisation, project and repository'],
      [{ fullName: 'contoso/Shop\nx/web' }, 'Azure DevOps organisation, project and repository'],
      [{ fullName: 'contoso/a\\b/web' }, 'Azure DevOps organisation, project and repository'],
      [{ cloneUrl: azure.cloneUrl.replace('https:', 'http:') }, 'not HTTPS'],
      [{ cloneUrl: azure.cloneUrl.replace('https://', 'https://u:p@') }, 'user name'],
      [{ cloneUrl: 'git@ssh.dev.azure.com:v3/contoso/x/y' }, 'cloneUrl'],
      [{ cloneUrl: azure.cloneUrl.replace('Web%20Shop', 'web') }, own],
      [{ cloneUrl: azure.cloneUrl.replace('/contoso/', '/fabrikam/') }, own],
      [{ cloneUrl: azure.cloneUrl.replace('/contoso/', '/x/../contoso/') }, own],
      [{ cloneUrl: azure.cloneUrl.replace('/contoso/R', '/contoso%2FR') }, own],
      [{ cloneUrl: `${azure.cloneUrl}/pullrequest/12` }, own],
      [{ cloneUrl: 'https://dev.azure.com/contoso/%E0%A4%A/_git/web' }, own],
      [{ mountPath: '/data/config/x' }, 'outside'],
    ]
    for (const [over, why] of bad) expect({ over, why: validateRepository({ ...azure, ...over }, opts) }).toEqual({ over, why: expect.stringContaining(why) })
    // GitLab's and a plain server's names stay as strict as they were
    for (const provider of ['gitlab', 'generic'] as const) expect(validateRepository({ ...azure, provider }, opts)).not.toBeNull()
  })

  test("RPO-4: a repository of Bitbucket: its two names and its own clone address, in Cloud and on a server", () => {
    const cloud: RunnerRepository = { id: 'bb', fullName: 'contoso/Shop', cloneUrl: 'https://bitbucket.org/contoso/Shop.git', defaultBranch: 'main', mountPath: '/data/workspace/contoso/Shop', provider: 'bitbucket' }
    const server: RunnerRepository = { ...cloud, fullName: 'PAY/shop', cloneUrl: 'https://code.example.com/bitbucket/scm/pay/shop.git', mountPath: '/data/workspace/PAY/shop' }
    for (const good of [cloud, server, { ...server, fullName: '~ada/shop', cloneUrl: 'https://code.example.com/scm/~ada/shop.git', mountPath: '/data/workspace/~ada/shop' }, { ...cloud, cloneUrl: 'https://bitbucket.org/Contoso/shop' }]) expect({ url: good.cloneUrl, why: validateRepository(good, opts) }).toEqual({ url: good.cloneUrl, why: null })
    expect(repositoryKey(cloud)).toBe('bitbucket:bitbucket.org/contoso/shop')
    const bad: Array<[Partial<RunnerRepository>, string]> = [
      [{ fullName: 'Shop' }, 'Bitbucket workspace or project and repository'],
      [{ fullName: 'contoso/team/Shop' }, 'Bitbucket workspace or project and repository'],
      [{ fullName: 'contoso/..' }, 'Bitbucket workspace or project and repository'],
      [{ fullName: 'contoso/a b' }, 'Bitbucket workspace or project and repository'],
      [{ cloneUrl: 'http://bitbucket.org/contoso/Shop.git' }, 'not HTTPS'],
      [{ cloneUrl: 'https://x-token-auth@bitbucket.org/contoso/Shop.git' }, 'user name'],
      [{ cloneUrl: 'git@bitbucket.org:contoso/Shop.git' }, 'cloneUrl'],
      [{ cloneUrl: 'https://bitbucket.org/contoso/api.git' }, 'own URL'],
      [{ cloneUrl: 'https://bitbucket.org/fabrikam/Shop.git' }, 'own URL'],
      [{ cloneUrl: 'https://bitbucket.org/x/../contoso/Shop.git' }, 'own URL'],
      [{ cloneUrl: 'https://bitbucket.org/contoso/Shop/pull-requests/2' }, 'own URL'],
      [{ cloneUrl: 'https://bitbucket.org/contoso%2FShop.git' }, 'own URL'],
      // the same path at another host is no address of Bitbucket Cloud's, and a server's has `scm`
      [{ cloneUrl: 'https://code.example.com/contoso/Shop.git' }, 'own URL'],
      [{ mountPath: '/data/config/x' }, 'outside'],
    ]
    for (const [over, why] of bad) expect({ over, why: validateRepository({ ...cloud, ...over }, opts) }).toEqual({ over, why: expect.stringContaining(why) })
  })

  test('RPO-4: what Bitbucket refuses, and what passes by itself', () => {
    for (const said of ["fatal: Authentication failed for 'https://bitbucket.org/contoso/Shop.git/'", "remote: You may not have access to this repository or it no longer exists in this workspace.\nfatal: unable to access 'https://bitbucket.org/contoso/Shop.git/': The requested URL returned error: 403", 'The access token of the Git connection to bitbucket.org is not valid: an owner or admin must replace it.']) expect({ said, code: classifyGitError(said, false) }).toEqual({ said, code: 'auth_failed' })
    expect(classifyGitError('Bitbucket is turned off for now.\nfatal: could not read Username', false)).toBe('platform_unavailable')
  })

  test('RPO-3.3: what Azure DevOps and Microsoft Entra ID refuse, and what passes by itself', () => {
    for (const said of ['Azure DevOps did not take the sign-in of the Git connection "contoso": an owner or admin must check it.', "remote: TF401019: The Git repository with name or identifier web does not exist or you do not have permissions for the operation you are attempting.\nfatal: repository not found", 'remote: TF400813: Resource not available for anonymous access. Client authentication required.\nfatal: Authentication failed']) expect({ said, code: classifyGitError(said, false) }).toEqual({ said, code: 'auth_failed' })
    for (const said of ['Microsoft Entra ID did not answer. Try again in a minute.', 'Azure DevOps is turned off for this organisation.']) expect({ said, code: classifyGitError(`${said}\nfatal: could not read Username`, false) }).toEqual({ said, code: 'platform_unavailable' })
  })

  test('PLT-06 texts and GitLab refusals are auth_failed; the host-token outage is platform_unavailable', () => {
    expect(classifyGitError(`${PLT06_INVALID('gitlab.example.com')}\nfatal: could not read Username`, false)).toBe('auth_failed')
    expect(classifyGitError('The access token of the Git connection to gitlab.example.com has expired: an owner or admin must replace it.', false)).toBe('auth_failed')
    expect(classifyGitError('remote: HTTP Basic: Access denied\nfatal: Authentication failed', false)).toBe('auth_failed')
    expect(classifyGitError('remote: You are not allowed to push code to this project.', false)).toBe('auth_failed')
    expect(classifyGitError('Git access to this host is not available right now (the platform could not be reached).', false)).toBe('platform_unavailable')
  })

  test("a GitLab and a GitHub repository with one name have different keys", () => {
    expect(repositoryKey({ ...base, fullName: 'acme/hello-world' })).toBe('gitlab:gitlab.example.com/acme/hello-world')
    expect(repositoryKey({ ...base, fullName: 'Acme/Hello-World', provider: undefined })).toBe('acme/hello-world')
  })
})

describe('Checkouts: GitLab repositories against the fake GitLab', () => {
  test('clones a subgroup project under a sub-path with no token in .git/config and the bot as committer, then fetches; GitHub is never asked', async () => {
    const root = freshRoot('clone')
    const { checkouts, connectedHosts } = make(root)
    checkouts.setRepositories([glRepo('acme/platform/api', root)], '1')
    expect(connectedHosts.at(-1)).toEqual([{ host: glHost(), fullName: 'acme/platform/api' }])
    const status = await checkouts.sync()
    const path = join(root, 'acme', 'platform', 'api')
    expect(status.repositories).toEqual([{ nameWithOwner: 'acme/platform/api', path, state: 'ready', lastFetchedAt: expect.any(String) }])
    expect(readFileSync(join(path, 'src', 'index.ts'), 'utf8')).toBe('export const answer = 42\n')
    const config = readFileSync(join(path, '.git', 'config'), 'utf8')
    expect(config).not.toContain(TOKEN_A)
    expect(config).toContain(`url = ${gl.baseUrl}/acme/platform/api.git`)
    expect(gitIn(path, ['config', '--local', 'user.name'])).toBe('nexgile')
    expect(gitIn(path, ['config', '--local', 'user.email'])).toBe('group_10_bot@noreply.127.0.0.1')
    expect(brokerCalls).toBe(0)
    // A commit pushed to GitLab meanwhile is fetched
    const work = mkdtempSync(join(dir, 'push-'))
    execFileSync('git', ['clone', '-q', gl.repositoryPath(1), work], { env })
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@x', 'commit', '-q', '--allow-empty', '-m', 'later'], { cwd: work, env })
    execFileSync('git', ['push', '-q', 'origin', 'HEAD:main'], { cwd: work, env })
    const again = await checkouts.sync()
    expect(again.repositories[0]!.state).toBe('ready')
    expect(gitIn(path, ['log', '-1', '--format=%s', 'origin/main'])).toBe('later')
    expect(lines.filter(l => l.includes('github.checkout') && l.includes('"result":"ok"')).map(l => /"action":"(\w+)"/.exec(l)?.[1])).toEqual(['clone', 'fetch'])
    expect(lines.join('\n')).not.toContain(TOKEN_A)
  }, 60_000)

  test('the host does not say who the connection is: commits have a name all the same, and the right one as soon as it is known', async () => {
    const root = freshRoot('nobody')
    const guess = { name: 'Nexgile Cloud', email: 'oauth2@noreply.127.0.0.1', isGuess: true }
    let said: typeof guess | { name: string; email: string } = guess
    const { checkouts } = make(root, { identityFor: async () => said })
    checkouts.setRepositories([glRepo('acme/platform/api', root)], '1')
    await checkouts.sync()
    const path = join(root, 'acme', 'platform', 'api')
    const author = () => {
      // as in a workspace without a GitHub connection: nothing but the checkout itself says who commits
      execFileSync('git', ['commit', '-q', '--allow-empty', '-m', 'x'], { cwd: path, env: { ...env, HOME: dir, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' } })
      return gitIn(path, ['log', '-1', '--format=%an <%ae>'])
    }
    expect(author()).toBe('Nexgile Cloud <oauth2@noreply.127.0.0.1>')
    said = { name: 'Shop bot', email: 'bot@contoso.test' }
    await checkouts.sync()
    expect(author()).toBe('Shop bot <bot@contoso.test>')
    // the host is away again: what is known stays
    said = guess
    await checkouts.sync()
    expect(author()).toBe('Shop bot <bot@contoso.test>')
  }, 60_000)

  test('a connection PLT-06 marked invalid and a repository without a token fail with their text, and Git is not run', async () => {
    const root = freshRoot('invalid')
    const before = gl.requests.length
    answer = {
      credentials: [credential(TOKEN_A, ['acme/platform/api'])],
      unavailable: [{ provider: 'gitlab', host: glHost(), repositories: ['acme/hello-world'], reason: 'credential_invalid', message: PLT06_INVALID(glHost()) }],
    }
    hostTokens.invalidate()
    const { checkouts } = make(root)
    checkouts.setRepositories([glRepo('acme/hello-world', root), glRepo('acme/platform/missing', root)], '1')
    const status = await checkouts.sync()
    expect(status.repositories[0]).toMatchObject({ state: 'failed', error: { code: 'auth_failed', message: PLT06_INVALID(glHost()) } })
    expect(status.repositories[1]).toMatchObject({ state: 'failed', error: { code: 'not_connected', message: 'The platform handed out no token for this repository: connect it to the workspace again.' } })
    expect(gl.requests.slice(before).filter(r => r.includes('.git/'))).toEqual([])
    expect(existsSync(join(root, 'acme', 'hello-world'))).toBe(false)
  }, 60_000)

  test('a token GitLab refuses is auth_failed and the tokens are read again; the replaced token then clones', async () => {
    const root = freshRoot('replaced')
    answer = { credentials: [credential(TOKEN_B, ['acme/hello-world'])] }
    hostTokens.invalidate()
    const { checkouts } = make(root)
    checkouts.setRepositories([glRepo('acme/hello-world', root)], '1')
    const refused = await checkouts.sync()
    expect(refused.repositories[0]).toMatchObject({ state: 'failed', error: { code: 'auth_failed' } })
    // An owner replaces the token in PLT-06: the platform now answers a token GitLab knows
    gl.addToken(TOKEN_B, { kind: 'project', targetId: 2, scopes: ['read_repository'] })
    const calls = platformCalls
    const ok = await checkouts.sync()
    expect(platformCalls).toBe(calls + 1)
    expect(ok.repositories[0]).toMatchObject({ state: 'ready' })
    // Replaced again while the runner holds the old one: the fetch GitLab refuses is tried once more with the new token
    const TOKEN_C = token('c')
    gl.addToken(TOKEN_C, { kind: 'project', targetId: 2, scopes: ['read_repository'] })
    gl.revoke(TOKEN_B)
    answer = { credentials: [credential(TOKEN_C, ['acme/hello-world'])] }
    const fetched = await checkouts.sync()
    expect(fetched.repositories[0]).toMatchObject({ state: 'ready' })
    expect(lines.filter(l => l.includes('"result":"retry"') && l.includes('"reason":"token_replaced"') && l.includes('"action":"fetch"'))).toHaveLength(1)
    // Refused with no new token: no second try
    gl.revoke(TOKEN_C)
    const refusedAgain = await checkouts.sync()
    expect(refusedAgain.repositories[0]).toMatchObject({ state: 'ready', error: { code: 'auth_failed' } })
    expect(lines.filter(l => l.includes('"result":"retry"'))).toHaveLength(1)
    const text = lines.join('\n')
    for (const t of [TOKEN_B, TOKEN_C]) expect(text).not.toContain(t)
  }, 60_000)

  test("the network gateway's refusal is named in the status", async () => {
    const root = freshRoot('egress')
    answer = { credentials: [credential(TOKEN_A, ['acme/hello-world'])] }
    hostTokens.invalidate()
    // A gateway that refuses every host: a plain request and a CONNECT both get 403 with the reason
    const gateway = net.createServer(s => {
      s.on('data', () => s.end('HTTP/1.1 403 Forbidden\r\nX-Nexgile-Egress-Reason: not_allowed\r\nContent-Length: 0\r\nConnection: close\r\n\r\n'))
      s.on('error', () => {})
    })
    await new Promise<void>(r => gateway.listen(0, '127.0.0.1', r))
    const proxyUrl = `http://127.0.0.1:${(gateway.address() as net.AddressInfo).port}`
    const proxied = { ...env, http_proxy: proxyUrl, HTTP_PROXY: proxyUrl, NO_PROXY: '', no_proxy: '' }
    try {
      const { checkouts } = make(root, { env: () => proxied, egressRefusal: url => egressRefusal(url, proxied) })
      checkouts.setRepositories([glRepo('acme/hello-world', root)], '1')
      const status = await checkouts.sync()
      expect(status.repositories[0]).toMatchObject({ state: 'failed', error: { code: 'git_error', message: `The network policy refused ${glHost()} (not_allowed): it is not on this workspace's network allow-list.` } })
      // Without the probe it is Git's own reason
      const { checkouts: plain } = make(freshRoot('egress-plain'), { env: () => proxied })
      plain.setRepositories([glRepo('acme/hello-world', join(dir, 'egress-plain', 'workspace'))], '1')
      expect((await plain.sync()).repositories[0]!.error?.message).toContain('403')
    } finally {
      gateway.close()
    }
  }, 60_000)

  test('a GitLab and a GitHub repository named alike are kept apart, also after a restart; the GitLab one disconnects alone', async () => {
    const root = freshRoot('alike')
    answer = { credentials: [credential(TOKEN_A, ['acme/hello-world'])] }
    hostTokens.invalidate()
    const github: RunnerRepository = { id: 'gh', fullName: 'acme/hello-world', cloneUrl: `${GITHUB}/acme/hello-world.git`, defaultBranch: 'main', mountPath: join(root, 'acme', 'hello-world') }
    const gitlab = glRepo('acme/hello-world', root, { mountPath: join(root, glHost().replace(':', '_'), 'acme', 'hello-world') })
    const first = make(root)
    first.checkouts.setRepositories([github, gitlab], '1')
    const status = await first.checkouts.sync()
    expect(status.repositories.map(r => [r.path, r.state])).toEqual([[github.mountPath, 'failed'], [gitlab.mountPath, 'ready']])
    expect(brokerCalls).toBe(1)
    // A restart reads the remembered list; the GitLab repository removed from the list is disconnected, GitHub's is not
    const second = make(root)
    second.checkouts.setRepositories([github], '2')
    const after = second.checkouts.status().repositories
    expect(after.map(r => [r.nameWithOwner, r.path, r.state])).toEqual([
      ['acme/hello-world', github.mountPath, 'cloning'],
      ['acme/hello-world', gitlab.mountPath, 'disconnected'],
    ])
    const state = JSON.parse(readFileSync(join(dir, 'alike-state.json'), 'utf8')) as { repositories: Array<{ key?: string }> }
    expect(state.repositories.map(r => r.key ?? 'github (by name)').sort()).toEqual(['github (by name)', `gitlab:${glHost()}/acme/hello-world`])
  }, 60_000)
  test('DBR-1.2: a read-only copy is cloned under the path of its connection, and its files go when it leaves the list or another one takes its name', async () => {
    const root = freshRoot('copy')
    answer = { credentials: [{ ...credential(TOKEN_A, ['acme/hello-world']), provider: 'generic', scopes: undefined }] }
    hostTokens.invalidate()
    const copy = (id: string) => glRepo('acme/hello-world', root, { id, provider: 'generic', readOnlyCopy: true })
    const kept = glRepo('acme/kept', root, { id: 'kept', provider: 'generic' })
    const path = join(root, 'acme', 'hello-world')
    const first = make(root)
    first.checkouts.setRepositories([copy('one')], '1')
    expect((await first.checkouts.sync()).repositories).toMatchObject([{ state: 'ready', path }])
    expect(first.checkouts.removedCopies()).toEqual([])
    // RPO-17: so a coding thread in it is told that it cannot push
    expect(first.checkouts.connected()).toMatchObject([{ path, readOnlyCopy: true }])
    writeFileSync(join(path, 'left.txt'), 'of the first one')

    // deleted and imported again under the same name: another database, so nothing of the old one stays
    first.checkouts.setRepositories([copy('two')], '2')
    expect(existsSync(join(path, 'left.txt'))).toBe(false)
    expect((await first.checkouts.sync()).repositories).toMatchObject([{ state: 'ready' }])

    // deleted while the runner was stopped: it is not shown as disconnected, and its files go, not those beside it
    mkdirSync(join(root, 'acme', 'kept'), { recursive: true })
    writeFileSync(join(root, 'acme', 'kept', 'own.txt'), 'work')
    const second = make(root)
    second.checkouts.setRepositories([kept], '3')
    expect(second.checkouts.connected().some((c) => c.readOnlyCopy)).toBe(false)
    expect(second.checkouts.status().repositories.map((r) => r.nameWithOwner)).toEqual(['acme/kept'])
    const removed = second.checkouts.removedCopies()
    expect(removed).toEqual([{ key: `generic:${glHost()}/acme/hello-world`, nameWithOwner: 'acme/hello-world', path }])
    expect(second.checkouts.forgetCopy(removed[0]!)).toBe(true)
    expect([existsSync(path), readFileSync(join(root, 'acme', 'kept', 'own.txt'), 'utf8')]).toEqual([false, 'work'])
    expect(second.checkouts.removedCopies()).toEqual([])
    const third = make(root)
    third.checkouts.setRepositories([kept], '4')
    expect(third.checkouts.removedCopies()).toEqual([])
  }, 60_000)

  test('RPO-3.3: a repository of Azure DevOps that was removed is still shown as disconnected after a restart', () => {
    const root = freshRoot('azure')
    const name = 'contoso/Rückgaben & Zahlung/Web Shop'
    const kept = glRepo('acme/hello-world', root)
    const azure: RunnerRepository = { id: 'az', fullName: name, cloneUrl: 'https://dev.azure.com/contoso/R%C3%BCckgaben%20%26%20Zahlung/_git/Web%20Shop', defaultBranch: 'main', mountPath: join(root, name), provider: 'azure_devops' }
    const first = make(root)
    first.checkouts.setRepositories([azure, kept], '1')
    expect(first.connectedHosts.at(-1)).toEqual([{ host: 'dev.azure.com', fullName: name }, { host: glHost(), fullName: 'acme/hello-world' }])
    mkdirSync(join(root, name, '.git'), { recursive: true })
    const second = make(root)
    second.checkouts.setRepositories([kept], '2')
    expect(second.checkouts.status().repositories.map(r => [r.nameWithOwner, r.path, r.state])).toContainEqual([name, join(root, name), 'disconnected'])
  })

  test('RPO-4: a repository of Bitbucket that was removed is still shown as disconnected after a restart', () => {
    const root = freshRoot('bitbucket')
    const kept = glRepo('acme/hello-world', root)
    const repos = ['contoso/Shop', '~ada/notes'].map((fullName): RunnerRepository => ({ id: fullName, fullName, cloneUrl: fullName.startsWith('~') ? `https://code.example.com/scm/${fullName}.git` : `https://bitbucket.org/${fullName}.git`, defaultBranch: 'main', mountPath: join(root, fullName), provider: 'bitbucket' }))
    const first = make(root)
    first.checkouts.setRepositories([...repos, kept], '1')
    expect(first.connectedHosts.at(-1)).toEqual([{ host: 'bitbucket.org', fullName: 'contoso/Shop' }, { host: 'code.example.com', fullName: '~ada/notes' }, { host: glHost(), fullName: 'acme/hello-world' }])
    for (const r of repos) mkdirSync(join(r.mountPath, '.git'), { recursive: true })
    const second = make(root)
    second.checkouts.setRepositories([kept], '2')
    for (const r of repos) expect(second.checkouts.status().repositories.map(x => [x.nameWithOwner, x.path, x.state])).toContainEqual([r.fullName, r.mountPath, 'disconnected'])
  })

  test('DBR-1.2: a remembered path outside the workspace, or behind a link, is never deleted', () => {
    const root = freshRoot('copy-paths')
    const outside = join(dir, 'outside')
    mkdirSync(join(outside, 'data'), { recursive: true })
    symlinkSync(outside, join(root, 'link'))
    const { checkouts } = make(root)
    for (const path of [outside, root, join(root, '..'), join(root, 'link', 'data')]) expect({ path, gone: checkouts.forgetCopy({ key: 'generic:x/y', nameWithOwner: 'acme/x', path }) }).toEqual({ path, gone: false })
    expect(existsSync(join(outside, 'data'))).toBe(true)
  })
})
