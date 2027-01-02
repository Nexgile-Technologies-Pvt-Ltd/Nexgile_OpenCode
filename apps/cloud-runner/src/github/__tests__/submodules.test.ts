/**
 * RPO-11: the submodules of the checkouts, against OPS-01's fake GitHub and through the real credential socket: read when
 * their repositories are connected, named with the reason when they are not, nested ones, a hostile `.gitmodules`, the
 * worktrees of threads, a new pinned commit, and the folders in which someone works.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import type { RunnerRepository } from '@nexgile/platform-client/internal'
import { startFakeGitHub, type FakeGitHub } from '../../../../../infra/dev/fake-github/server.ts'
import { lineIn, shortFolder } from '../../__tests__/helpers/line-in.ts'
import { setLogWriters } from '../../log.ts'
import { Checkouts } from '../checkouts.ts'
import { startCredentialSocket, type CredentialSocket } from '../credential-socket.ts'
import { readGitHubHost, type GitHubHost } from '../host.ts'
import { MODULES_FOLDER } from '../submodules.ts'

const HELPERS = resolve(import.meta.dir, '../../../../../infra/runner/bin')
const NAMES = ['shop', 'libs-core', 'libs-money', 'libs-deep', 'libs-deeper', 'private-lib'] as const
type Name = (typeof NAMES)[number]

let fake: FakeGitHub
let dir: string
let host: GitHubHost
let socket: CredentialSocket
let env: NodeJS.ProcessEnv
let broker: Parameters<typeof startCredentialSocket>[0]['broker'] & ConstructorParameters<typeof Checkouts>[0]['broker']
let restore: () => void
const connected = new Set<string>()
const lines: string[] = []
/** The commits pushed below, by repository. */
const sha: Record<string, string> = {}

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@acme.test', ...args], { env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1' }, stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim()

/** Pushes one commit: files, and submodules as `[path, address, commit]`; an address of null leaves the entry out of `.gitmodules`. */
function push(name: Name, files: Record<string, string>, submodules: ReadonlyArray<readonly [string, string | null, string]> = [], branch = 'main'): string {
  const work = mkdtempSync(join(dir, 'push-'))
  git(work, 'init', '-q', '-b', 'main')
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(work, path)), { recursive: true })
    writeFileSync(join(work, path), text)
  }
  if (submodules.length > 0 && files['.gitmodules'] === undefined) {
    writeFileSync(join(work, '.gitmodules'), submodules.filter(s => s[1] !== null).map(([path, url]) => `[submodule "${path}"]\n\tpath = ${path}\n\turl = ${url}\n`).join(''))
  }
  git(work, 'add', '-A')
  for (const [path, , commit] of submodules) git(work, 'update-index', '--add', '--cacheinfo', `160000,${commit},${path}`)
  git(work, 'commit', '-q', '-m', 'files')
  git(work, 'push', '-q', '--force', fake.state.gitDir(`acme-dev/${name}`), `HEAD:refs/heads/${branch}`)
  return (sha[name] = git(work, 'rev-parse', 'HEAD'))
}

beforeAll(async () => {
  restore = setLogWriters({ info: l => lines.push(l), warn: l => lines.push(l), error: l => lines.push(l) })
  dir = mkdtempSync(join(tmpdir(), 'submodules-'))
  fake = await startFakeGitHub({ port: 0 })
  host = readGitHubHost(n => ({ GITHUB_API_URL: fake.webUrl, GITHUB_WEB_URL: fake.webUrl } as Record<string, string>)[n], 'test', []).github
  for (const name of NAMES) fake.state.createRepository({ owner: 'acme-dev', name, template: null, private: true, grant: true })
  const t = fake.state.createInstallationToken(1001, NAMES.filter(n => n !== 'private-lib'))
  const repositories = NAMES.map(n => `acme-dev/${n}`)
  const access = { token: t.token, expiresAt: t.expiresAt, repositories, installations: [{ token: t.token, repositories }], botLogin: 'nexgile-dev[bot]', commitIdentity: { name: 'b', email: 'b@x' } }
  broker = { get: async () => access, current: () => access, allows: (name: string) => connected.has(name.toLowerCase()), refused: () => false }
  const sock = lineIn(shortFolder('sm-'), 'git.sock')
  socket = await startCredentialSocket({ path: sock, broker, host, allowHttp: true })
  mkdirSync(join(dir, 'home'))
  env = { ...process.env, HOME: join(dir, 'home'), NEXGILE_GIT_CREDENTIAL_SOCKET: sock, GIT_CONFIG_NOSYSTEM: '1' }
}, 60_000)

afterAll(async () => {
  restore()
  await socket?.close()
  await fake?.stop()
  rmSync(dir, { recursive: true, force: true })
})

function make(name: string, repositories: readonly Name[], over: Partial<ConstructorParameters<typeof Checkouts>[0]> = {}) {
  const root = join(dir, name, 'workspace')
  mkdirSync(root, { recursive: true })
  const repo = (n: Name): RunnerRepository => ({ id: `r-${n}`, fullName: `acme-dev/${n}`, cloneUrl: `${fake.webUrl}/acme-dev/${n}.git`, defaultBranch: 'main', mountPath: join(root, 'acme-dev', n) })
  const checkouts = new Checkouts({
    workspaceRoot: root,
    runnerId: 'runner-1',
    host,
    broker,
    stateFile: join(dir, `${name}-state.json`),
    helpersDir: HELPERS,
    allowHttp: true,
    env: () => env,
    onConnected: names => {
      connected.clear()
      for (const n of names) connected.add(n.toLowerCase())
    },
    ...over,
  })
  checkouts.setRepositories(repositories.map(repo), name)
  return { checkouts, repo, at: (n: Name, ...path: string[]) => join(root, 'acme-dev', n, ...path) }
}

const SAME = (name: Name) => `../${name}.git`

describe('submodules of a checkout', () => {
  test('a connected one is read at its pinned commit; one that is not connected is named, and its folder stays empty', async () => {
    const pinned = push('libs-core', { 'src/pay.ts': 'export function pay() {}\n' })
    push('libs-core', { 'src/pay.ts': 'export function payLater() {}\n' })
    push('private-lib', { 'secret.ts': 'export const secret = 1\n' })
    push('shop', { 'src/app.ts': 'export {}\n' }, [['libs/core', SAME('libs-core'), pinned], ['libs/private', SAME('private-lib'), sha['private-lib']!]])
    // the pinned commit is on no branch now, as after a force push: the host still gives it
    const { checkouts, at } = make('basic', ['shop', 'libs-core'])
    await checkouts.sync()
    expect(readFileSync(at('shop', 'libs/core/src/pay.ts'), 'utf8')).toContain('pay()')
    expect(git(at('shop', 'libs/core'), 'rev-parse', 'HEAD')).toBe(pinned)
    expect(readdirSync(at('shop', 'libs/private'))).toEqual([])
    expect(checkouts.connected().find(c => c.path === at('shop'))!.submodules).toEqual([
      { path: 'libs/core', repository: 'acme-dev/libs-core', host: null, state: 'read' },
      { path: 'libs/private', repository: 'acme-dev/private-lib', host: null, state: 'not_connected' },
    ])
    // Git sees an unchanged checkout: nothing to commit, and the folder is a submodule
    expect(git(at('shop'), 'status', '--porcelain')).toBe('')
    expect(git(at('shop'), 'ls-files', '--', 'libs/core')).toBe('libs/core')
    expect(lines.join('\n')).not.toContain('private-lib')
  }, 60_000)

  const states = (checkouts: Checkouts, root: string) => (checkouts.connected().find(c => c.path === root)!.submodules ?? []).map(m => `${m.path} ${m.state}`)

  test('nested ones are followed three levels down, and the fourth is named', async () => {
    push('libs-deeper', { 'd.ts': '' })
    push('libs-deep', { 'c.ts': '' }, [['four', SAME('libs-deeper'), sha['libs-deeper']!]])
    push('libs-money', { 'b.ts': '' }, [['three', SAME('libs-deep'), sha['libs-deep']!]])
    push('libs-core', { 'a.ts': '' }, [['two', SAME('libs-money'), sha['libs-money']!]])
    push('shop', { 'src/app.ts': '' }, [['one', SAME('libs-core'), sha['libs-core']!]])
    const { checkouts, at } = make('nested', ['shop', 'libs-core', 'libs-money', 'libs-deep', 'libs-deeper'])
    await checkouts.sync()
    expect(states(checkouts, at('shop'))).toEqual(['one read', 'one/two read', 'one/two/three read', 'one/two/three/four too_deep'])
    expect(existsSync(at('shop', 'one/two/three/c.ts'))).toBe(true)
    expect(readdirSync(at('shop', 'one/two/three/four'))).toEqual([])
    expect(git(at('shop'), 'status', '--porcelain')).toBe('')
  }, 60_000)

  test('a hostile .gitmodules fetches nothing, runs nothing and is reported', async () => {
    const ran = join(dir, 'ran')
    const local = join(dir, 'local.git')
    git(dir, 'init', '-q', '--bare', local)
    const core = push('libs-core', { 'a.ts': '' })
    const bad: Array<[string, string]> = [
      ['m/local', local],
      ['m/file', `file://${local}`],
      ['m/up', '../../../../local.git'],
      ['m/ext', `ext::sh -c touch% ${ran}`],
      ['m/dash', `--upload-pack=touch ${ran}`],
      ['m/other', 'https://git.example.test/acme-dev/libs-core.git'],
    ]
    const config = [
      ...bad.map(([path, url]) => `[submodule "${path}"]\n\tpath = ${path}\n\turl = "${url}"\n`),
      // An address that is fine, with a command for `git submodule update`
      `[submodule "m/core"]\n\tpath = m/core\n\turl = ${SAME('libs-core')}\n\tupdate = !touch ${ran}\n`,
      // A name and a password in the address: they are not used, and not shown
      `[submodule "m/user"]\n\tpath = m/user\n\turl = http://someone:secret@${new URL(fake.webUrl).host}/acme-dev/libs-core.git\n`,
      // An entry for a folder that is no submodule, and one that leaves the checkout
      `[submodule "x"]\n\tpath = ../../outside\n\turl = ${SAME('libs-core')}\n`,
      '[core]\n\tsshCommand = touch ' + ran + '\n\tfsmonitor = touch ' + ran + '\n',
    ].join('')
    push('shop', { '.gitmodules': config }, [...bad.map(([path]) => [path, null, core] as const), ['m/core', null, core], ['m/user', null, core]])
    const { checkouts, at } = make('hostile', ['shop', 'libs-core'])
    const before = fake.requests.length
    await checkouts.sync()
    expect(states(checkouts, at('shop'))).toEqual(['m/core read', 'm/dash refused', 'm/ext refused', 'm/file refused', 'm/local refused', 'm/other other_host', 'm/up refused', 'm/user read'])
    for (const [path] of bad) expect(readdirSync(at('shop', path))).toEqual([])
    expect(existsSync(ran)).toBe(false)
    expect(existsSync(join(dir, 'hostile', 'outside'))).toBe(false)
    const asked = new Set(fake.requests.slice(before).map(r => /^\/([^/]+\/[^/]+)\.git\//.exec(r.path)?.[1]).filter(Boolean))
    expect([...asked].sort()).toEqual(['acme-dev/libs-core', 'acme-dev/shop'])
    // What the person reads names no secret and no path of the machine
    expect(JSON.stringify(checkouts.connected())).not.toContain('secret')
    expect(lines.join('\n')).not.toMatch(/secret|local\.git|example\.test/)
  }, 60_000)

  test('a commit that is gone, an entry without an address and a repository without access each have their reason', async () => {
    push('libs-core', { 'a.ts': '' })
    push('private-lib', { 'b.ts': '' })
    push('shop', { 'app.ts': '' }, [['gone', SAME('libs-core'), 'a'.repeat(40)], ['nowhere', null, sha['libs-core']!], ['private', SAME('private-lib'), sha['private-lib']!]])
    // Connected to the project, and the installation's token does not reach it any more
    const { checkouts, at } = make('reasons', ['shop', 'libs-core', 'private-lib'])
    const status = await checkouts.sync()
    expect(states(checkouts, at('shop'))).toEqual(['gone commit_missing', 'nowhere no_address', 'private unavailable'])
    expect(status.repositories.find(r => r.path === at('shop'))!.state).toBe('ready')
  }, 60_000)

  test('an address over SSH and one in other letters name the connected repository, which is fetched over HTTPS', async () => {
    const core = push('libs-core', { 'a.ts': '' })
    const name = new URL(fake.webUrl).hostname
    push('shop', { 'app.ts': '' }, [['ssh', `git@${name}:acme-dev/libs-core.git`, core], ['upper', `${fake.webUrl}/Acme-Dev/Libs-Core`, core]])
    const { checkouts, at } = make('ssh', ['shop', 'libs-core'])
    await checkouts.sync()
    expect(states(checkouts, at('shop'))).toEqual(['ssh read', 'upper read'])
    expect(existsSync(at('shop', 'ssh/a.ts'))).toBe(true)
  }, 60_000)

  test('a repository that the agent may open is a submodule too, and its token is asked for only then', async () => {
    const core = push('libs-core', { 'a.ts': '' })
    push('shop', { 'app.ts': '' }, [['core', SAME('libs-core'), core]])
    const { checkouts, repo, at } = make('openable', ['shop'])
    await checkouts.sync()
    expect(states(checkouts, at('shop'))).toEqual(['core not_connected'])
    expect([...connected]).toEqual(['acme-dev/shop'])
    checkouts.setOpenable([repo('libs-core'), repo('libs-money')])
    await checkouts.sync()
    expect(states(checkouts, at('shop'))).toEqual(['core read'])
    expect([...connected].sort()).toEqual(['acme-dev/libs-core', 'acme-dev/shop'])
    checkouts.setOpenable([])
    expect([...connected]).toEqual(['acme-dev/shop'])
  }, 60_000)

  test("where people work, a folder with files is left alone; a thread's worktree gets the commit of its own branch", async () => {
    const one = push('libs-core', { 'a.ts': 'one\n' })
    push('shop', { 'app.ts': '1' }, [['core', SAME('libs-core'), one]])
    const { checkouts, at } = make('people', ['shop', 'libs-core'])
    await checkouts.sync()
    writeFileSync(at('shop', 'core/a.ts'), 'my change\n')
    const two = push('libs-core', { 'a.ts': 'two\n' })
    // the same app.ts: a checkout that somebody changed is not moved, so Git would ask the host for a new file in
    // `worktree add` below, and the host is in this process, which waits for that command
    push('shop', { 'app.ts': '1' }, [['core', SAME('libs-core'), two]])
    await checkouts.sync()
    expect(readFileSync(at('shop', 'core/a.ts'), 'utf8')).toBe('my change\n')

    const worktree = join(dir, 'people', 'threads', 't1')
    git(at('shop'), 'worktree', 'add', '-q', '-b', 'nexgile/t1', worktree, 'origin/main')
    expect(readdirSync(join(worktree, 'core'))).toEqual([])
    expect((await checkouts.submodulesInWorktree(worktree)).map(m => m.state)).toEqual(['read'])
    expect(readFileSync(join(worktree, 'core/a.ts'), 'utf8')).toBe('two\n')
    // One clone serves the checkout and its threads
    expect(readdirSync(at('shop', '.git', MODULES_FOLDER))).toHaveLength(1)
    // A commit made in it is a change of the thread's repository, and the thread's worktree can be removed and come back
    writeFileSync(join(worktree, 'core/a.ts'), 'three\n')
    git(join(worktree, 'core'), 'commit', '-q', '-a', '-m', 'three')
    expect(git(worktree, 'status', '--porcelain')).toBe('M core')
    git(at('shop'), 'worktree', 'remove', '--force', worktree)
    git(at('shop'), 'worktree', 'add', '-q', worktree, 'nexgile/t1')
    expect((await checkouts.submodulesInWorktree(worktree)).map(m => m.state)).toEqual(['read'])
    expect(readFileSync(join(worktree, 'core/a.ts'), 'utf8')).toBe('two\n')
    // Its base moves the submodule on, and nobody changed it here: it is moved with the merge, else it stays
    const three = push('libs-core', { 'a.ts': 'four\n' })
    git(worktree, 'update-index', '--cacheinfo', `160000,${three},core`)
    const before = git(worktree, 'rev-parse', 'HEAD')
    git(worktree, 'commit', '-q', '-m', 'moves core')
    writeFileSync(join(worktree, 'core/a.ts'), 'mine\n')
    await checkouts.submodulesInWorktree(worktree, before)
    expect(git(join(worktree, 'core'), 'rev-parse', 'HEAD')).toBe(two)
    git(join(worktree, 'core'), 'checkout', '-q', '--', 'a.ts')
    await checkouts.submodulesInWorktree(worktree)
    expect(git(join(worktree, 'core'), 'rev-parse', 'HEAD')).toBe(two)
    await checkouts.submodulesInWorktree(worktree, before)
    expect(readFileSync(join(worktree, 'core/a.ts'), 'utf8')).toBe('four\n')
    expect(git(worktree, 'status', '--porcelain')).toBe('')
    // A folder that is no worktree of a checkout gets nothing
    expect(await checkouts.submodulesInWorktree(join(dir, 'home'))).toEqual([])
  }, 60_000)

  test('where nobody works it follows the pinned commit, and a submodule that is gone is removed', async () => {
    const one = push('libs-core', { 'a.ts': 'one\n' })
    push('libs-money', { 'm.ts': '' })
    push('shop', { 'app.ts': '1' }, [['core', SAME('libs-core'), one], ['money', SAME('libs-money'), sha['libs-money']!]])
    const { checkouts, at } = make('follow', ['shop', 'libs-core', 'libs-money'], { followDefault: true })
    await checkouts.sync()
    expect(states(checkouts, at('shop'))).toEqual(['core read', 'money read'])
    const two = push('libs-core', { 'a.ts': 'two\n' })
    push('shop', { 'app.ts': '2' }, [['core', SAME('libs-core'), two]])
    await checkouts.sync()
    expect(states(checkouts, at('shop'))).toEqual(['core read'])
    expect(readFileSync(at('shop', 'core/a.ts'), 'utf8')).toBe('two\n')
    expect(existsSync(at('shop', 'money'))).toBe(false)
    expect(git(at('shop'), 'status', '--porcelain')).toBe('')
  }, 60_000)

  test('after a push the files follow what the index has fetched, without a sync, and only where nobody works (#1311)', async () => {
    const one = push('libs-core', { 'a.ts': 'one\n' })
    push('shop', { 'app.ts': '1' }, [['core', SAME('libs-core'), one]])
    for (const followDefault of [true, false]) {
      const { checkouts, at } = make(`indexed-${followDefault}`, ['shop', 'libs-core'], { followDefault })
      await checkouts.sync()
      const before = readFileSync(at('shop', 'app.ts'), 'utf8')
      const two = push('libs-core', { 'a.ts': `two ${followDefault}\n` })
      push('shop', { 'app.ts': `2 ${followDefault}` }, [['core', SAME('libs-core'), two]])
      // what the index does with a push
      git(at('shop'), 'fetch', '-q', fake.state.gitDir('acme-dev/shop'), '+main:refs/remotes/origin/main')
      expect(readFileSync(at('shop', 'app.ts'), 'utf8')).toBe(before)
      await checkouts.followIndexed(at('shop'))
      expect(readFileSync(at('shop', 'app.ts'), 'utf8')).toBe(followDefault ? '2 true' : before)
      if (followDefault) expect(readFileSync(at('shop', 'core/a.ts'), 'utf8')).toBe('two true\n')
      await checkouts.followIndexed(join(at('shop'), 'gone'))
    }
  }, 60_000)

  test('nothing is written through a symbolic link that was put in the way', async () => {
    const core = push('libs-core', { 'a.ts': '' })
    push('shop', { 'app.ts': '' })
    const { checkouts, at } = make('links', ['shop', 'libs-core'])
    await checkouts.sync()
    const outside = join(dir, 'links', 'outside')
    mkdirSync(outside)
    symlinkSync(outside, at('shop', 'libs'))
    push('shop', { 'app.ts': '' }, [['libs/core', SAME('libs-core'), core]])
    git(at('shop'), 'fetch', '-q', fake.state.gitDir('acme-dev/shop'), 'main')
    git(at('shop'), 'update-ref', 'HEAD', 'FETCH_HEAD')
    await checkouts.sync()
    expect(states(checkouts, at('shop'))).toEqual(['libs/core unavailable'])
    expect(readdirSync(outside)).toEqual([])
  }, 60_000)

  test('switched off, no submodule is fetched and none is spoken of', async () => {
    const core = push('libs-core', { 'a.ts': '' })
    push('shop', { 'app.ts': '' }, [['core', SAME('libs-core'), core]])
    let off = true
    const { checkouts, at } = make('off', ['shop', 'libs-core'], { submodulesOff: () => off })
    await checkouts.sync()
    expect(checkouts.connected().find(c => c.path === at('shop'))!.submodules).toBeUndefined()
    expect(readdirSync(at('shop', 'core'))).toEqual([])
    expect(await checkouts.submodulesInWorktree(at('shop'))).toEqual([])
    off = false
    await checkouts.sync()
    expect(states(checkouts, at('shop'))).toEqual(['core read'])
  }, 60_000)
})
