/**
 * RUN-03's checkouts against OPS-01's fake GitHub, through the real credential socket and
 * `git-credential-nexgile`: validation of the connected list, clone then fetch, the `.git/config` token check,
 * `*.partial-*` folders, `disconnected`, `clone_timeout` (a Git route held for 5 s, a 2 s timeout), auth and
 * platform failures, and one sync at a time.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import type { RunnerRepository, WorkspaceInfo } from '@nexgile/platform-client/internal'
import type { CloudWorkspaceStatus } from '@nexgile/shared/protocol'
import { startFakeGitHub, type FakeGitHub } from '../../../../../infra/dev/fake-github/server.ts'
import { lineIn, shortFolder } from '../../__tests__/helpers/line-in.ts'
import { setLogWriters } from '../../log.ts'
import { Checkouts, classifyGitError, lastLine, REPOSITORY_REFRESH_MS, startRepositoryRefresh, validateRepository } from '../checkouts.ts'
import { startCredentialSocket, type CredentialSocket } from '../credential-socket.ts'
import { readGitHubHost, type GitHubHost } from '../host.ts'
import { GitHubAccessError, UNAVAILABLE_MESSAGE, type GitHubAccess } from '../token-broker.ts'

const HELPERS = resolve(import.meta.dir, '../../../../../infra/runner/bin')
const hostOf = (url: string): GitHubHost => readGitHubHost(n => ({ GITHUB_API_URL: url, GITHUB_WEB_URL: url } as Record<string, string>)[n], 'test', []).github

let fake: FakeGitHub
let dir: string
let host: GitHubHost
let socket: CredentialSocket
let access: GitHubAccess
let platformUp = true
const connected = new Set<string>()
const broker = {
  async get() {
    if (!platformUp) throw new GitHubAccessError(UNAVAILABLE_MESSAGE, 'platform_unavailable')
    return access
  },
  current: () => access,
  allows: (name: string) => connected.has(name.toLowerCase()),
  refused: () => false,
}
const lines: string[] = []
let restore: () => void
let env: NodeJS.ProcessEnv

beforeAll(async () => {
  fake = await startFakeGitHub({ port: 0 })
  host = hostOf(fake.webUrl)
  dir = mkdtempSync(join(tmpdir(), 'checkouts-'))
  const t = fake.state.createInstallationToken(1001, ['hello-world'])
  access = { token: t.token, expiresAt: t.expiresAt, repositories: ['acme-dev/hello-world'], installations: [{ token: t.token, repositories: ['acme-dev/hello-world'] }], botLogin: 'nexgile-dev[bot]', commitIdentity: { name: 'b', email: 'b@x' } }
  const sock = lineIn(shortFolder('co-'), 'git.sock')
  socket = await startCredentialSocket({ path: sock, broker, host, allowHttp: true })
  mkdirSync(join(dir, 'home'))
  env = { ...process.env, HOME: join(dir, 'home'), NEXGILE_GIT_CREDENTIAL_SOCKET: sock, GIT_CONFIG_NOSYSTEM: '1' }
}, 60_000)

afterAll(async () => {
  await socket?.close()
  await fake?.stop()
  rmSync(dir, { recursive: true, force: true })
})

beforeEach(() => {
  lines.length = 0
  platformUp = true
  restore = setLogWriters({ info: l => lines.push(l), warn: l => lines.push(l), error: l => lines.push(l) })
})
afterEach(() => restore())

const repo = (fullName: string, root: string, over: Partial<RunnerRepository> = {}): RunnerRepository => ({
  id: `r-${fullName}`,
  fullName,
  cloneUrl: `${fake.webUrl}/${fullName}.git`,
  defaultBranch: 'main',
  mountPath: join(root, fullName),
  ...over,
})

function make(root: string, over: Partial<ConstructorParameters<typeof Checkouts>[0]> = {}) {
  const changes: CloudWorkspaceStatus[] = []
  const checkouts = new Checkouts({
    workspaceRoot: root,
    runnerId: 'runner-1',
    host,
    broker,
    // Kept out of the test's folders, as the runner keeps it in its config folder.
    stateFile: join(dir, `${basename(dirname(root))}-state.json`),
    helpersDir: HELPERS,
    allowHttp: true,
    env: () => env,
    onChange: s => changes.push(s),
    onConnected: names => {
      connected.clear()
      for (const n of names) connected.add(n.toLowerCase())
    },
    ...over,
  })
  return { checkouts, changes }
}

const freshRoot = (name: string) => {
  const root = join(dir, name, 'workspace')
  mkdirSync(root, { recursive: true })
  return root
}

describe('validateRepository', () => {
  const root = '/data/workspace'
  const h = () => hostOf('http://127.0.0.1:4110')
  const base: RunnerRepository = { id: 'r', fullName: 'acme-dev/hello-world', cloneUrl: 'http://127.0.0.1:4110/acme-dev/hello-world.git', defaultBranch: 'main', mountPath: '/data/workspace/acme-dev/hello-world' }
  test('a good entry passes', () => {
    expect(validateRepository(base, { workspaceRoot: root, host: h() })).toBeNull()
  })
  test('refuses bad names, paths outside the root, and clone URLs of another host, with a user, or of another repository', () => {
    const bad: Array<[Partial<RunnerRepository>, string]> = [
      [{ fullName: '../config' }, 'fullName'],
      [{ fullName: 'acme-dev/..' }, 'fullName names'],
      [{ fullName: 'acme-dev' }, 'fullName'],
      [{ mountPath: '/data/workspace/../config' }, 'outside'],
      [{ mountPath: '/data/config' }, 'outside'],
      [{ mountPath: '/data/workspace' }, 'outside'],
      [{ mountPath: 'acme-dev/hello-world' }, 'absolute'],
      [{ cloneUrl: 'http://127.0.0.1:4111/acme-dev/hello-world.git' }, 'GITHUB_WEB_URL'],
      [{ cloneUrl: 'https://127.0.0.1:4110/acme-dev/hello-world.git' }, 'GITHUB_WEB_URL'],
      [{ cloneUrl: 'http://evil.example/acme-dev/hello-world.git' }, 'GITHUB_WEB_URL'],
      [{ cloneUrl: 'http://x-access-token:ghs_abc@127.0.0.1:4110/acme-dev/hello-world.git' }, 'user name'],
      [{ cloneUrl: 'http://127.0.0.1:4110/acme-dev/other.git' }, 'own URL'],
      [{ cloneUrl: 'http://127.0.0.1:4110/acme-dev/hello-world.git?x=1' }, 'query'],
      [{ cloneUrl: 'file:///data/config' }, 'GITHUB_WEB_URL'],
      [{ cloneUrl: 'ext::sh -c touch% /tmp/pwned' }, 'URL'],
    ]
    for (const [over, why] of bad) expect(validateRepository({ ...base, ...over }, { workspaceRoot: root, host: h() })).toContain(why)
  })
  test('refuses a mountPath under a symbolic link (to the config folder)', () => {
    const r = freshRoot('links')
    mkdirSync(join(dir, 'links', 'config'), { recursive: true })
    symlinkSync(join(dir, 'links', 'config'), join(r, 'acme-dev'))
    expect(validateRepository({ ...base, mountPath: join(r, 'acme-dev', 'hello-world') }, { workspaceRoot: r, host: h() })).toContain('symbolic link')
  })
})

describe('classifyGitError and lastLine', () => {
  test('codes', () => {
    expect(classifyGitError('', true)).toBe('clone_timeout')
    expect(classifyGitError('This repository is not connected to this cloud workspace.\nfatal: ...', false)).toBe('not_connected')
    expect(classifyGitError(`${UNAVAILABLE_MESSAGE}\n`, false)).toBe('platform_unavailable')
    expect(classifyGitError('fatal: write error: No space left on device', false)).toBe('disk_full')
    expect(classifyGitError("remote: Repository not found.\nfatal: repository 'x' not found", false)).toBe('auth_failed')
    expect(classifyGitError('fatal: Authentication failed for', false)).toBe('auth_failed')
    expect(classifyGitError('fatal: something else', false)).toBe('git_error')
  })
  test('the last line, without a token or a user in a URL', () => {
    expect(lastLine('a\nfatal: unable to access \'http://x-access-token:ghs_abcdefghijklmnopqrstuvwx@h/r.git\': 500\n\n')).toBe("fatal: unable to access 'http://h/r.git': 500")
    expect(lastLine('token ghs_abcdefghijklmnopqrstuvwx leaked')).not.toContain('ghs_abcdefghij')
  })
})

describe('Checkouts', () => {
  test('clones a connected repository with no token in .git/config, then fetches it; one log line each', async () => {
    const root = freshRoot('clone')
    const { checkouts, changes } = make(root)
    checkouts.setRepositories([repo('acme-dev/hello-world', root)], '1')
    expect(checkouts.ready()).toBe(false)
    expect(checkouts.status().repositories[0]).toMatchObject({ nameWithOwner: 'acme-dev/hello-world', state: 'cloning', lastFetchedAt: null })
    const status = await checkouts.sync()
    const path = join(root, 'acme-dev', 'hello-world')
    expect(status.repositories).toEqual([{ nameWithOwner: 'acme-dev/hello-world', path, state: 'ready', lastFetchedAt: expect.any(String) }])
    expect(status.tokenExpiresAt).toBe(new Date(access.expiresAt).toISOString())
    expect(checkouts.ready()).toBe(true)
    expect(existsSync(join(path, 'src', 'greet.ts'))).toBe(true)
    const config = readFileSync(join(path, '.git', 'config'), 'utf8')
    expect(config).not.toMatch(/x-access-token|ghs_/)
    expect(config).toContain(`url = ${fake.webUrl}/acme-dev/hello-world.git`)
    expect(readdirSync(join(root, 'acme-dev'))).toEqual(['hello-world'])
    expect(changes.some(c => c.repositories[0]?.state === 'cloning')).toBe(true)
    expect(lines.filter(l => l.includes('github.checkout') && l.includes('"action":"clone"') && l.includes('"result":"ok"'))).toHaveLength(1)
    // The second sync fetches.
    const again = await checkouts.sync()
    expect(again.repositories[0]!.state).toBe('ready')
    expect(lines.filter(l => l.includes('"action":"fetch"') && l.includes('"result":"ok"'))).toHaveLength(1)
    expect(lines.join('\n')).not.toContain(access.token)
    // A fetch that fails keeps the clone, which may be behind from then on, until one works again
    const git = (...args: string[]) => Bun.spawnSync(['git', '-C', path, ...args])
    expect(checkouts.connected()[0]!.behind).toBeUndefined()
    git('remote', 'set-url', 'origin', join(root, 'nowhere.git'))
    expect((await checkouts.sync()).repositories[0]).toMatchObject({ state: 'ready', error: { code: expect.any(String) } })
    expect(checkouts.connected()[0]).toMatchObject({ behind: true, failedCode: expect.any(String) })
    git('remote', 'set-url', 'origin', `${fake.webUrl}/acme-dev/hello-world.git`)
    await checkouts.sync()
    expect(checkouts.connected()[0]!.behind).toBeUndefined()
    expect(checkouts.connected()[0]!.failedCode).toBeUndefined()
    // A repository the token does not cover: GitHub says not found.
    checkouts.setRepositories([repo('acme-dev/hello-world', root), repo('acme-dev/specs-demo', root)], '2')
    const both = await checkouts.sync()
    expect(both.repositories[1]).toMatchObject({ nameWithOwner: 'acme-dev/specs-demo', state: 'failed', error: { code: 'auth_failed' } })
    // The folder above them takes its trust from those that are there (workspace-root-trust.ts)
    expect(checkouts.connected().map(c => [c.nameWithOwner, c.failed, c.failedCode])).toEqual([['acme-dev/hello-world', undefined, undefined], ['acme-dev/specs-demo', true, 'auth_failed']])
    expect(existsSync(join(root, 'acme-dev', 'specs-demo'))).toBe(false)
    expect(readdirSync(join(root, 'acme-dev')).filter(n => n.includes('.partial-'))).toEqual([])
  }, 60_000)

  test('invalid entries are failed with invalid_repository and nothing is written outside the root', async () => {
    const root = freshRoot('invalid')
    const parent = join(dir, 'invalid')
    mkdirSync(join(parent, 'config'))
    symlinkSync(join(parent, 'config'), join(root, 'linked'))
    const before = readdirSync(parent).sort()
    const { checkouts } = make(root)
    checkouts.setRepositories([
      repo('../config', root, { mountPath: join(root, 'x') }),
      repo('acme-dev/hello-world', root, { mountPath: `${root}/../config` }),
      repo('acme-dev/hello-world', root, { id: 'r2', mountPath: join(root, 'linked', 'hello-world') }),
    ], '1')
    const status = await checkouts.sync()
    expect(status.repositories.map(r => [r.state, r.error?.code])).toEqual([['failed', 'invalid_repository'], ['failed', 'invalid_repository'], ['failed', 'invalid_repository']])
    expect(readdirSync(parent).sort()).toEqual(before)
    expect(readdirSync(join(parent, 'config'))).toEqual([])
    expect(checkouts.connected()).toEqual([])
    expect(checkouts.ready()).toBe(true)
  })

  test('leftover *.partial-* folders are deleted; checkouts are not looked into', () => {
    const root = freshRoot('partials')
    mkdirSync(join(root, 'acme-dev', 'hello-world.partial-old-runner', '.git'), { recursive: true })
    mkdirSync(join(root, 'acme-dev', 'kept', '.git'), { recursive: true })
    mkdirSync(join(root, 'acme-dev', 'kept', 'x.partial-y'), { recursive: true })
    const { checkouts } = make(root)
    expect(checkouts.removeLeftovers()).toEqual({ partials: [join(root, 'acme-dev', 'hello-world.partial-old-runner')], locks: [] })
    expect(existsSync(join(root, 'acme-dev', 'kept', 'x.partial-y'))).toBe(true)
  })

  test("the lock files a killed runner's Git left are deleted, so a commit works again; nothing else is", async () => {
    const root = freshRoot('locks')
    const { checkouts } = make(root)
    checkouts.setRepositories([repo('acme-dev/hello-world', root)], '1')
    await checkouts.sync()
    const path = join(root, 'acme-dev', 'hello-world')
    const commit = (cwd: string) => Bun.spawnSync(['git', '-c', 'user.name=Test', '-c', 'user.email=test@example.test', 'commit', '--quiet', '--allow-empty', '-m', 'after the crash'], { cwd, stderr: 'pipe' })
    expect(Bun.spawnSync(['git', 'worktree', 'add', '--quiet', '-b', 'thread/one', join(root, 'threads', 'one')], { cwd: path }).exitCode).toBe(0)
    const outside = join(root, 'outside')
    mkdirSync(outside)
    symlinkSync(outside, join(path, '.git', 'refs', 'linked'))
    const left = ['index.lock', 'HEAD.lock', 'objects/info/commit-graph.lock', 'refs/heads/main.lock', 'worktrees/one/index.lock'].map(name => join(path, '.git', name))
    const kept = [join(outside, 'x.lock'), join(path, 'yarn.lock'), join(path, '.git', 'hooks', 'mine.lock')]
    for (const file of [...left, ...kept]) {
      mkdirSync(dirname(file), { recursive: true })
      writeFileSync(file, '')
    }
    expect(commit(path).stderr.toString()).toContain('.lock')
    expect(commit(join(root, 'threads', 'one')).exitCode).not.toBe(0)

    // A newer Git tidies up by itself a moment after it was used, and has a lock of its own meanwhile
    const { partials, locks } = checkouts.removeLeftovers()
    expect({ partials, locks: locks.filter(path => !path.endsWith(join('objects', 'maintenance.lock'))) }).toEqual({ partials: [], locks: left.sort() })
    expect(kept.map(file => existsSync(file))).toEqual([true, true, true])
    expect(commit(path).exitCode).toBe(0)
    expect(commit(join(root, 'threads', 'one')).exitCode).toBe(0)
  })

  test('a repository removed from the list is disconnected, keeps its checkout, and stays so after a restart', async () => {
    const root = freshRoot('disconnect')
    const first = make(root)
    first.checkouts.setRepositories([repo('acme-dev/hello-world', root)], '1')
    await first.checkouts.sync()
    first.checkouts.setRepositories([], '2')
    const path = join(root, 'acme-dev', 'hello-world')
    expect(first.checkouts.status().repositories).toEqual([{ nameWithOwner: 'acme-dev/hello-world', path, state: 'disconnected', lastFetchedAt: expect.any(String) }])
    expect(connected.has('acme-dev/hello-world')).toBe(false)
    expect(existsSync(join(path, '.git'))).toBe(true)
    const second = make(root)
    second.checkouts.setRepositories([], '2')
    expect(second.checkouts.status().repositories[0]!.state).toBe('disconnected')
    // Connected again: the checkout is used (fetch, not clone).
    second.checkouts.setRepositories([repo('acme-dev/hello-world', root)], '3')
    expect(second.checkouts.status().repositories[0]!.state).toBe('ready')
    await second.checkouts.sync()
    expect(lines.some(l => l.includes('"action":"fetch"'))).toBe(true)
  }, 60_000)

  describe('a repository that got another name or place on its server (#2305)', () => {
    const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, env, encoding: 'utf8' }).trim()
    const rename = (from: string, to: string) => fake.state.renameRepository(fake.state.repo(from)!, to)
    const names = () => fake.state.fixtures.repositories.filter(r => r.id === 4001 || r.id === 4002).map(r => r.fullName)
    /** As the platform lists it: the same row, the new name, the folder that it had. */
    const now = (root: string, fullName: string, over: Partial<RunnerRepository> = {}) => repo(fullName, root, { id: 'r-acme-dev/hello-world', mountPath: join(root, 'acme-dev', 'hello-world'), ...over })
    afterEach(() => {
      const [shop, specs] = names()
      if (specs !== 'acme-dev/specs-demo') rename(specs!, 'acme-dev/specs-demo')
      if (shop !== 'acme-dev/hello-world') rename(shop!, 'acme-dev/hello-world')
    })

    test('its checkout stays with the unfinished work in it, and fetches and pushes under the new name', async () => {
      const root = freshRoot('renamed')
      const { checkouts } = make(root)
      checkouts.setRepositories([repo('acme-dev/hello-world', root)], '1')
      await checkouts.sync()
      const path = join(root, 'acme-dev', 'hello-world')
      const worktree = join(root, 'worktree-of-a-thread')
      git(path, 'worktree', 'add', '-q', '-b', 'nexgile/late', worktree)
      writeFileSync(join(worktree, 'late.txt'), 'unfinished\n')
      git(path, 'remote', 'add', 'mirror', 'https://mirror.example.test/acme-dev/hello-world.git')
      git(path, 'config', 'branch.review.remote', `${fake.webUrl}/Acme-Dev/hello-world`)

      rename('acme-dev/hello-world', 'acme-dev/webshop')
      checkouts.setRepositories([now(root, 'acme-dev/webshop')], '2')
      // Nobody is told to wait: the folder is there as before
      expect(checkouts.status().repositories).toEqual([{ nameWithOwner: 'acme-dev/webshop', path, state: 'ready', lastFetchedAt: expect.any(String) }])
      expect(checkouts.renamed()).toEqual([])
      await checkouts.sync()
      expect(checkouts.status().repositories).toEqual([{ nameWithOwner: 'acme-dev/webshop', path, state: 'ready', lastFetchedAt: expect.any(String) }])
      const address = `${fake.webUrl}/acme-dev/webshop.git`
      expect([git(worktree, 'remote', 'get-url', 'origin'), git(path, 'config', 'branch.review.remote')]).toEqual([address, address])
      expect(git(path, 'remote', 'get-url', 'mirror')).toBe('https://mirror.example.test/acme-dev/hello-world.git')
      expect(readFileSync(join(worktree, 'late.txt'), 'utf8')).toBe('unfinished\n')
      expect(lines.filter(l => l.includes('"action":"fetch"') && l.includes('acme-dev/webshop')).map(l => JSON.parse(l.slice(l.indexOf('{'))).result)).toEqual(['ok'])
      expect(readdirSync(join(root, 'acme-dev'))).toEqual(['hello-world'])

      const [one, ...more] = checkouts.renamed()
      expect([one!.was, one!.host, one!.repo.fullName, more.length]).toEqual(['acme-dev/hello-world', host.host, 'acme-dev/webshop', 0])
      // A runner that ends before all of it followed asks for it again
      const second = make(root).checkouts
      second.setRepositories([now(root, 'acme-dev/webshop')], '2')
      await second.sync()
      expect(second.renamed().map(r => r.was)).toEqual(['acme-dev/hello-world'])
      second.followed(second.renamed()[0]!)
      expect(second.renamed()).toEqual([])
      const third = make(root).checkouts
      third.setRepositories([now(root, 'acme-dev/webshop')], '2')
      await third.sync()
      expect(third.renamed()).toEqual([])
    }, 60_000)

    test('moved to another account while the workspace was stopped, by a runner that kept no ids; the old name belongs to a new repository', async () => {
      const root = freshRoot('moved')
      const stateFile = join(dir, 'moved-state.json')
      const first = make(root, { stateFile }).checkouts
      first.setRepositories([repo('acme-dev/hello-world', root)], '1')
      await first.sync()
      const kept = JSON.parse(readFileSync(stateFile, 'utf8')) as { repositories: Array<Record<string, unknown>> }
      for (const r of kept.repositories) delete r.id
      writeFileSync(stateFile, JSON.stringify(kept))

      const before = access
      const both = fake.state.createInstallationToken(1001, ['hello-world', 'specs-demo']).token
      access = { ...access, token: both, installations: [{ token: both, repositories: ['acme-dev/webshop', 'acme-dev/hello-world'] }] }
      rename('acme-dev/hello-world', 'acme-dev/webshop')
      rename('acme-dev/specs-demo', 'acme-dev/hello-world')
      const { checkouts } = make(root, { stateFile })
      const old = repo('acme-dev/hello-world', root, { id: 'r-new', mountPath: join(root, '127.0.0.1', 'acme-dev', 'hello-world') })
      checkouts.setRepositories([now(root, 'acme-dev/webshop'), old], '2')
      await checkouts.sync()
      access = before
      const path = join(root, 'acme-dev', 'hello-world')
      expect(checkouts.connected().map(c => [c.nameWithOwner, c.path])).toEqual([['acme-dev/webshop', path], ['acme-dev/hello-world', old.mountPath]])
      expect(git(path, 'remote', 'get-url', 'origin')).toBe(`${fake.webUrl}/acme-dev/webshop.git`)
      expect(git(old.mountPath, 'remote', 'get-url', 'origin')).toBe(old.cloneUrl)
      expect(checkouts.renamed().map(r => [r.was, r.repo.id])).toEqual([['acme-dev/hello-world', 'r-acme-dev/hello-world']])
    }, 60_000)

    test.each([
      ['gitlab', 'group/sub/shop', 'https://gitlab.example.test/group/sub/shop.git', 'group/webshop', 'https://gitlab.example.test/group/webshop.git'],
      ['bitbucket', 'SHOP/shop', 'https://bitbucket.example.test/scm/shop/shop.git', 'WEB/webshop', 'https://bitbucket.example.test/scm/web/webshop.git'],
      ['azure_devops', 'contoso/Order shop/shop', 'https://dev.azure.com/contoso/Order%20shop/_git/shop', 'contoso/Order shop/web shop', 'https://dev.azure.com/contoso/Order%20shop/_git/web%20shop'],
    ] as const)('on %s: the checkout asks at the new address, also while the host does not answer', async (provider, was, from, name, to) => {
      const root = freshRoot(`renamed-${provider}`)
      const path = join(root, was)
      const { checkouts } = make(root)
      const listed = (fullName: string, cloneUrl: string) => repo(fullName, root, { id: 'r-1', provider, cloneUrl, mountPath: path })
      mkdirSync(path, { recursive: true })
      git(path, 'init', '-q')
      git(path, 'remote', 'add', 'origin', from)
      checkouts.setRepositories([listed(was, from)], '1')
      await checkouts.sync()
      checkouts.setRepositories([listed(name, to)], '2')
      await checkouts.sync()
      expect(git(path, 'remote', 'get-url', 'origin')).toBe(to)
      expect(checkouts.status().repositories).toMatchObject([{ nameWithOwner: name, path, state: 'ready', error: { code: 'platform_unavailable' } }])
      expect(checkouts.renamed().map(r => [r.was, r.host, r.repo.fullName])).toEqual([[was, new URL(to).host, name]])
    }, 30_000)

    test('an address that somebody gave origin themselves stays', async () => {
      const root = freshRoot('own-address')
      const { checkouts } = make(root)
      checkouts.setRepositories([repo('acme-dev/hello-world', root)], '1')
      await checkouts.sync()
      const path = join(root, 'acme-dev', 'hello-world')
      git(path, 'remote', 'set-url', 'origin', 'https://mirror.example.test/acme-dev/hello-world.git')
      checkouts.setRepositories([now(root, 'acme-dev/webshop')], '2')
      await checkouts.sync()
      expect(git(path, 'remote', 'get-url', 'origin')).toBe('https://mirror.example.test/acme-dev/hello-world.git')
    }, 60_000)

    describe('another default branch', () => {
      const bare = () => fake.state.gitDir('acme-dev/hello-world')
      const headOf = (path: string) => git(path, 'symbolic-ref', '--short', 'refs/remotes/origin/HEAD')
      afterEach(() => {
        for (const name of git(bare(), 'for-each-ref', '--format=%(refname:short)', 'refs/heads').split('\n')) if (name === 'trunk') git(bare(), 'branch', '-m', 'trunk', 'main')
        git(bare(), 'symbolic-ref', 'HEAD', 'refs/heads/main')
      })

      test('with another name, the earlier one gone: new threads start from it, the folder goes on with what is in it, and the threads are to hear of it', async () => {
        const root = freshRoot('default-renamed')
        const { checkouts } = make(root)
        checkouts.setRepositories([repo('acme-dev/hello-world', root)], '1')
        await checkouts.sync()
        const path = join(root, 'acme-dev', 'hello-world')
        writeFileSync(join(path, 'notes.txt'), 'not committed\n')
        expect(headOf(path)).toBe('origin/main')
        git(bare(), 'branch', '-m', 'main', 'trunk')
        // Somebody fetches before the platform heard of it: nothing is decided yet
        await checkouts.sync()
        expect(checkouts.renamedBranches()).toEqual([])
        checkouts.setRepositories([repo('acme-dev/hello-world', root, { defaultBranch: 'trunk' })], '2')
        await checkouts.sync()
        expect([headOf(path), git(path, 'symbolic-ref', '--short', 'HEAD'), git(path, 'rev-parse', '--abbrev-ref', 'trunk@{upstream}')]).toEqual(['origin/trunk', 'trunk', 'origin/trunk'])
        expect(readFileSync(join(path, 'notes.txt'), 'utf8')).toBe('not committed\n')
        expect(git(path, 'branch', '--list', 'main')).toBe('')
        // also by the next runner, when this one ends before the threads heard of it
        const second = make(root).checkouts
        second.setRepositories([repo('acme-dev/hello-world', root, { defaultBranch: 'trunk' })], '2')
        expect(second.renamedBranches()).toEqual([{ checkout: path, was: 'main', now: 'trunk' }])
        second.followedBranch(second.renamedBranches()[0]!)
        await second.sync()
        expect([second.renamedBranches(), make(root).checkouts.renamedBranches()]).toEqual([[], []])
      }, 60_000)

      test('another one while the earlier stays: new threads start from it, and nothing else changes', async () => {
        const root = freshRoot('default-other')
        const { checkouts } = make(root)
        checkouts.setRepositories([repo('acme-dev/hello-world', root)], '1')
        await checkouts.sync()
        const path = join(root, 'acme-dev', 'hello-world')
        git(bare(), 'branch', 'trunk', 'main')
        try {
          checkouts.setRepositories([repo('acme-dev/hello-world', root, { defaultBranch: 'trunk' })], '2')
          await checkouts.sync()
          expect([headOf(path), git(path, 'symbolic-ref', '--short', 'HEAD'), checkouts.renamedBranches()]).toEqual(['origin/trunk', 'main', []])
        } finally {
          git(bare(), 'branch', '-D', 'trunk')
        }
      }, 60_000)
    })

    test('two repositories that change their names with each other keep each their own folder', async () => {
      const root = freshRoot('swapped')
      const { checkouts } = make(root)
      const at = (fullName: string, was: string) => repo(fullName, root, { id: `r-${was}`, mountPath: join(root, was) })
      checkouts.setRepositories([at('acme-dev/one', 'acme-dev/one'), at('acme-dev/two', 'acme-dev/two')], '1')
      checkouts.setRepositories([at('acme-dev/two', 'acme-dev/one'), at('acme-dev/one', 'acme-dev/two')], '2')
      expect(checkouts.status().repositories.map(r => [r.nameWithOwner, r.path])).toEqual([['acme-dev/two', join(root, 'acme-dev/one')], ['acme-dev/one', join(root, 'acme-dev/two')]])
    })
  })

  test('a clone over the timeout is clone_timeout, leaves nothing, and the next sync clones it', async () => {
    let hold = true
    const proxy = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      async fetch(req) {
        const url = new URL(req.url)
        if (hold && url.pathname.endsWith('/info/refs')) await new Promise(r => setTimeout(r, 5_000))
        const body = req.method === 'GET' || req.method === 'HEAD' ? undefined : await req.arrayBuffer()
        return fetch(`${fake.webUrl}${url.pathname}${url.search}`, { method: req.method, headers: req.headers, body })
      },
    })
    try {
      const slowHost = hostOf(`http://127.0.0.1:${proxy.port}`)
      const slowSocketPath = lineIn(shortFolder('co-'), 'git.sock')
      const slowSocket = await startCredentialSocket({ path: slowSocketPath, broker, host: slowHost, allowHttp: true })
      const root = freshRoot('timeout')
      const { checkouts } = make(root, { host: slowHost, cloneTimeoutMs: 2_000, env: () => ({ ...env, NEXGILE_GIT_CREDENTIAL_SOCKET: slowSocketPath }) })
      checkouts.setRepositories([repo('acme-dev/hello-world', root, { cloneUrl: `http://127.0.0.1:${proxy.port}/acme-dev/hello-world.git` })], '1')
      const started = performance.now()
      const status = await checkouts.sync()
      expect(performance.now() - started).toBeLessThan(4_500)
      expect(status.repositories[0]).toMatchObject({ state: 'failed', error: { code: 'clone_timeout' } })
      expect(readdirSync(root).flatMap(o => readdirSync(join(root, o)))).toEqual([])
      hold = false
      const retried = await checkouts.sync()
      expect(retried.repositories[0]!.state).toBe('ready')
      await slowSocket.close()
    } finally {
      proxy.stop(true)
    }
  }, 60_000)

  test('a platform that is down is platform_unavailable, and Git is not run', async () => {
    const root = freshRoot('down')
    const { checkouts } = make(root)
    checkouts.setRepositories([repo('acme-dev/hello-world', root)], '1')
    platformUp = false
    const status = await checkouts.sync()
    expect(status.repositories[0]).toMatchObject({ state: 'failed', error: { code: 'platform_unavailable', message: UNAVAILABLE_MESSAGE } })
    expect(readdirSync(root)).toEqual([])
  })

  test('two syncs at once: one list request, one clone, the same result for both', async () => {
    const root = freshRoot('single')
    const { checkouts } = make(root)
    let refreshes = 0
    const refresh = async (): Promise<WorkspaceInfo> => {
      refreshes++
      return { id: '0190a000-0000-7000-8000-0000000000a1', orgId: '0190a000-0000-7000-8000-0000000000a2', name: 'W', kind: 'standard', repositories: [repo('acme-dev/hello-world', root)], repositoriesVersion: '9' }
    }
    const [a, b] = await Promise.all([checkouts.sync(refresh), checkouts.sync(refresh)])
    expect(refreshes).toBe(1)
    expect(a).toEqual(b)
    expect(a.repositories[0]!.state).toBe('ready')
    expect(checkouts.repositoriesVersion()).toBe('9')
    expect(lines.filter(l => l.includes('"action":"clone"'))).toHaveLength(1)
  }, 60_000)

  test("the refresh every 10 minutes is not work (RUN-08's idle rule); a sync somebody waits for is, also one that joins a refresh", async () => {
    const root = freshRoot('background')
    const { checkouts } = make(root)
    checkouts.setRepositories([repo('acme-dev/hello-world', root)], '1')
    expect([checkouts.syncing(), checkouts.working()]).toEqual([false, false])
    // The first sync of a start: the runner is busy while it clones
    const first = checkouts.sync()
    expect([checkouts.syncing(), checkouts.working()]).toEqual([true, true])
    await first
    expect([checkouts.syncing(), checkouts.working()]).toEqual([false, false])

    // The timer's refresh fetches in the background: a sync runs, but the runner is not busy with it
    const fetched = () => lines.filter(l => l.includes('"action":"fetch"') && l.includes('"result":"ok"')).length
    const refresh = checkouts.sync(undefined, { background: true })
    expect([checkouts.syncing(), checkouts.working()]).toEqual([true, false])
    expect((await refresh).repositories[0]!.state).toBe('ready')
    expect(fetched()).toBe(1)

    // A person presses Sync while a refresh runs: they get that sync, and from then on somebody waits for it
    const again = checkouts.sync(undefined, { background: true })
    expect(checkouts.working()).toBe(false)
    const asked = checkouts.sync()
    expect(asked).toBe(again)
    expect(checkouts.working()).toBe(true)
    await asked
    expect(fetched()).toBe(2)
    // ...and the refresh after it is a background one again; a second refresh that meets it changes nothing
    const later = checkouts.sync(undefined, { background: true })
    expect(checkouts.sync(undefined, { background: true })).toBe(later)
    expect([checkouts.syncing(), checkouts.working()]).toEqual([true, false])
    await later
    expect([checkouts.syncing(), checkouts.working()]).toEqual([false, false])
  }, 60_000)

  test('an empty folder at the mount path is replaced; a folder with files is not', async () => {
    const root = freshRoot('existing')
    mkdirSync(join(root, 'acme-dev', 'hello-world'), { recursive: true })
    const { checkouts } = make(root)
    checkouts.setRepositories([repo('acme-dev/hello-world', root)], '1')
    expect((await checkouts.sync()).repositories[0]!.state).toBe('ready')
    const root2 = freshRoot('existing2')
    mkdirSync(join(root2, 'acme-dev', 'hello-world'), { recursive: true })
    writeFileSync(join(root2, 'acme-dev', 'hello-world', 'notes.txt'), 'mine')
    const second = make(root2)
    second.checkouts.setRepositories([repo('acme-dev/hello-world', root2)], '1')
    const status = await second.checkouts.sync()
    expect(status.repositories[0]).toMatchObject({ state: 'failed', error: { code: 'git_error' } })
    expect(readFileSync(join(root2, 'acme-dev', 'hello-world', 'notes.txt'), 'utf8')).toBe('mine')
    expect(execFileSync('ls', [join(root2, 'acme-dev')], { encoding: 'utf8' }).trim()).toBe('hello-world')
  }, 60_000)
})

// MCH-3: a disk that began as the copy of a build's
describe('checkouts that a build made', () => {
  const git = (at: string, ...args: string[]) => execFileSync('git', ['-C', at, '-c', 'user.name=A', '-c', 'user.email=a@acme.test', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8', env }).trim()
  /** A commit on `branch` of the repository on the server. */
  const push = (name: string, files: Record<string, string>, branch = 'main'): string => {
    const work = mkdtempSync(join(dir, 'push-'))
    git(work, 'clone', '-q', fake.state.gitDir('acme-dev/hello-world'), '.')
    for (const [file, text] of Object.entries(files)) writeFileSync(join(work, file), text)
    git(work, 'add', '-A')
    git(work, 'commit', '-q', '-m', name)
    git(work, 'push', '-q', fake.state.gitDir('acme-dev/hello-world'), `HEAD:refs/heads/${branch}`)
    return git(work, 'rev-parse', 'HEAD')
  }
  /** What a build left: a clone at an older commit, with files that Git does not keep. */
  const built = async (name: string) => {
    const root = freshRoot(name)
    const path = join(root, 'acme-dev', 'hello-world')
    const first = make(root)
    first.checkouts.setRepositories([repo('acme-dev/hello-world', root)], '1')
    await first.checkouts.sync()
    mkdirSync(join(path, 'node_modules'))
    writeFileSync(join(path, 'node_modules', 'lib'), 'installed')
    const commit = git(path, 'rev-parse', 'HEAD')
    const followed: Array<[string, string]> = []
    const begin = (newDisk: boolean, over: Partial<RunnerRepository> = {}) => {
      const { checkouts } = make(root, { prepared: { newDisk, commitOf: (p) => (p === path && followed.length === 0 ? commit : null), done: (p, at) => followed.push([p, at]) } })
      checkouts.setRepositories([repo('acme-dev/hello-world', root, over)], '1')
      return checkouts
    }
    return { path, commit, followed, begin }
  }

  test('move to the newest commit before they count as ready, and keep what was installed', async () => {
    const b = await built('built-moves')
    const newest = push('newer', { 'NEW.md': 'new', 'in-the-way': 'of git' })
    // A file that a step left where the new commit has one of its own
    writeFileSync(join(b.path, 'in-the-way'), 'of the build')
    const checkouts = b.begin(true)
    expect(checkouts.ready()).toBe(false)
    expect((await checkouts.sync()).repositories[0]).toMatchObject({ state: 'ready' })
    expect(git(b.path, 'rev-parse', 'HEAD')).toBe(newest)
    expect(git(b.path, 'symbolic-ref', '--short', 'HEAD')).toBe('main')
    expect(git(b.path, 'rev-parse', '--abbrev-ref', 'main@{upstream}')).toBe('origin/main')
    expect(readFileSync(join(b.path, 'NEW.md'), 'utf8')).toBe('new')
    expect(readFileSync(join(b.path, 'in-the-way'), 'utf8')).toBe('of git')
    expect(readFileSync(join(b.path, 'node_modules', 'lib'), 'utf8')).toBe('installed')
    expect(b.followed).toEqual([[b.path, newest]])
    // Once: a later commit is the person's to fetch, as in every checkout
    push('later', { 'LATER.md': 'x' })
    await checkouts.sync()
    expect(git(b.path, 'rev-parse', 'HEAD')).toBe(newest)
  }, 60_000)

  test('a default branch that has another name since the build', async () => {
    const b = await built('built-renamed')
    const newest = push('on trunk', { 'TRUNK.md': 'x' }, 'trunk')
    await b.begin(true, { defaultBranch: 'trunk' }).sync()
    expect(git(b.path, 'symbolic-ref', '--short', 'HEAD')).toBe('trunk')
    expect(git(b.path, 'rev-parse', 'HEAD')).toBe(newest)
    expect(git(b.path, 'branch', '--format=%(refname:short)')).toBe('trunk')
  }, 60_000)

  test('a repository that has another name since the build: its folder stays, and it asks at the new address', async () => {
    const root = freshRoot('built-other-name')
    const path = join(root, 'acme-dev', 'earlier')
    mkdirSync(path, { recursive: true })
    git(path, 'clone', '-q', fake.state.gitDir('acme-dev/hello-world'), '.')
    git(path, 'remote', 'set-url', 'origin', `${fake.webUrl}/acme-dev/earlier.git`)
    git(path, 'remote', 'set-head', 'origin', 'main')
    mkdirSync(join(path, 'node_modules'))
    const commit = git(path, 'rev-parse', 'HEAD')
    const newest = push('since the build', { 'SINCE.md': 'x' })
    const { checkouts } = make(root, { prepared: { newDisk: true, commitOf: p => (p === path ? commit : null), done: () => {}, nameOf: (id, p) => (p === path && id === 'r-9' ? 'acme-dev/earlier' : null) } })
    checkouts.setRepositories([repo('acme-dev/hello-world', root, { id: 'r-9', mountPath: path })], '1')
    expect((await checkouts.sync()).repositories[0]).toMatchObject({ nameWithOwner: 'acme-dev/hello-world', path, state: 'ready' })
    expect(git(path, 'remote', 'get-url', 'origin')).toBe(repo('acme-dev/hello-world', root).cloneUrl)
    expect([git(path, 'rev-parse', 'HEAD'), existsSync(join(path, 'node_modules'))]).toEqual([newest, true])
    // and after the next start, when the build is only what the disk began as
    const again = make(root, { prepared: { newDisk: false, commitOf: () => null, done: () => {}, nameOf: () => 'acme-dev/earlier' } }).checkouts
    again.setRepositories([repo('acme-dev/hello-world', root, { id: 'r-9', mountPath: path })], '1')
    expect((await again.sync()).repositories[0]).toMatchObject({ path, state: 'ready' })
  }, 60_000)

  test('a first fetch that fails: a later one moves them, unless somebody began to work', async () => {
    const quiet = await built('built-late')
    const busy = await built('built-late-busy')
    const committed = await built('built-late-commit')
    platformUp = false
    for (const b of [quiet, busy, committed]) {
      expect((await b.begin(true).sync()).repositories[0]).toMatchObject({ state: 'ready', error: { code: 'platform_unavailable' } })
      expect(b.followed).toEqual([])
    }
    platformUp = true
    const newest = push('while it was away', { 'AWAY.md': 'x' })
    writeFileSync(join(busy.path, 'README.md'), 'mine')
    git(committed.path, 'commit', '-q', '--allow-empty', '-m', 'mine')
    const own = git(committed.path, 'rev-parse', 'HEAD')
    for (const b of [quiet, busy, committed]) await b.begin(false).sync()
    expect(git(quiet.path, 'rev-parse', 'HEAD')).toBe(newest)
    expect(git(busy.path, 'rev-parse', 'HEAD')).toBe(busy.commit)
    expect(readFileSync(join(busy.path, 'README.md'), 'utf8')).toBe('mine')
    expect(git(committed.path, 'rev-parse', 'HEAD')).toBe(own)
    // None of them is looked at again
    expect([quiet, busy, committed].map(b => b.followed.length)).toEqual([1, 1, 1])
  }, 60_000)

  test('a repository that is new since the build is cloned as always', async () => {
    const root = freshRoot('built-other')
    const { checkouts } = make(root, { prepared: { newDisk: true, commitOf: () => null, done: () => { throw new Error('not one of the build') } } })
    checkouts.setRepositories([repo('acme-dev/hello-world', root)], '1')
    expect((await checkouts.sync()).repositories[0]!.state).toBe('ready')
  }, 60_000)
})

describe('startRepositoryRefresh', () => {
  test('the timer asks for a background sync with the list read again, every 10 minutes (never more often than once a second)', async () => {
    expect(REPOSITORY_REFRESH_MS).toBe(600_000)
    const calls: Array<{ refresh: unknown; opts: unknown }> = []
    const refresh = async (): Promise<WorkspaceInfo> => { throw new Error('not called here') }
    const timer = startRepositoryRefresh({ sync: (r, opts) => { calls.push({ refresh: r, opts }); return Promise.resolve({ repositories: [], tokenExpiresAt: null } as unknown as CloudWorkspaceStatus) } }, refresh, 0.000_001)
    try {
      await Bun.sleep(1_150)
      expect(calls).toEqual([{ refresh, opts: { background: true } }])
    } finally {
      clearInterval(timer)
    }
  })
})
