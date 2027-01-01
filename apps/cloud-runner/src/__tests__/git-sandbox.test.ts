/**
 * RUN-21 (#572): the runner's own Git runs in bubblewrap. The plan of a call (`git-sandbox/plan.ts`), the plan socket
 * and the shim (`server.ts`, `shim.ts`), and with bubblewrap the break-out itself: a checkout's `.git/config` and hooks
 * set `core.fsmonitor`, a `filter.<x>.clean` driver, `core.sshCommand` and hooks that write a marker outside the
 * sandbox; after the runner's own status, diff, add, commit, checkout and worktree calls, no marker exists outside,
 * and markers inside the checkout show the planted code did run, confined.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'bun:test'
import { spawn, spawnSync } from 'node:child_process'
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import net from 'node:net'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { detectSandboxBackend, overlapsAny } from '@nexgile/shared/sandbox'
import { addOwnOrgSkillsRepository, syncOrgSkills, type OrgSkillsEnvironment } from '@nexgile/shared/skills'
import { evaluateSkillsPolicy, NO_SKILLS_POLICY } from '@nexgile/shared/skills/skills-policy'
import type { CommandLauncher, LaunchRequest } from '@nexgile/shared/sandbox/command-launcher'
import { bunStartFlags, isBunRuntime } from '@nexgile/shared/utils/bun-start-flags'
import { commandEnv, pathWithout } from '../sandbox-launcher.ts'
import { humanishName, nearestExisting, parseGitArgv, planGitCall, type GitPlanContext } from '../git-sandbox/plan.ts'
import { launchRequestFor, startGitSandbox, type GitCallOutcome, type GitSandbox } from '../git-sandbox/server.ts'
import { findRealGit, gitSandboxSettings, hostEnvironment, IMAGE_SHIM_DIR, preinstalledShimDir, startRunnerGitSandbox, type RunnerGitSandbox } from '../git-sandbox/start.ts'
import { shellWord, shimScript, SHIM_NOT_RUNNING, SHIM_PROBE_FLAG } from '../git-sandbox/shim.ts'

const REAL_GIT = findRealGit(process.env.PATH) ?? '/usr/bin/git'

/**
 * The runner, its Git shim (a sh script) and the plan socket run only in the Linux image: Windows unit skips the parts
 * that run them (DSK-06; macOS runs them, as a POSIX system).
 */
const NOT_ON_WINDOWS = process.platform === 'win32'

function gitDirect(cwd: string, ...args: string[]): string {
  const run = spawnSync(REAL_GIT, args, { cwd, encoding: 'utf8', env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1' } })
  if (run.status !== 0) throw new Error(`git ${args.join(' ')}: ${run.stderr}`)
  return run.stdout.trim()
}

let root: string
beforeAll(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'run21-')))
})
afterAll(() => {
  rmSync(root, { recursive: true, force: true })
})

describe('parseGitArgv', () => {
  it('reads the global options before the subcommand, as git.c does', () => {
    expect(parseGitArgv(['-c', 'core.quotepath=false', '-c', 'color.ui=false', 'status', '--porcelain'])).toEqual({ noRepository: false, chdirs: [], subcommand: 'status', rest: ['--porcelain'] })
    expect(parseGitArgv(['-C', 'a', '-C', '', '-C', 'b', '--no-pager', 'log', '-1'])).toMatchObject({ chdirs: ['a', 'b'], subcommand: 'log', rest: ['-1'] })
    expect(parseGitArgv(['--git-dir=/x/.git', '--work-tree', '/x', 'diff'])).toMatchObject({ gitDir: '/x/.git', workTree: '/x', subcommand: 'diff' })
    expect(parseGitArgv(['--git-dir', '/y', '--namespace=n', '--literal-pathspecs', 'add', '--', '-weird'])).toMatchObject({ gitDir: '/y', subcommand: 'add', rest: ['--', '-weird'] })
    expect(parseGitArgv(['--config-env', 'a.b=ENV', '--exec-path=/opt/x', 'fetch'])).toMatchObject({ subcommand: 'fetch', noRepository: false })
    expect(parseGitArgv(['--version'])).toMatchObject({ noRepository: true, subcommand: '' })
    expect(parseGitArgv(['-C', '/x', '--exec-path'])).toMatchObject({ noRepository: true })
    expect(parseGitArgv([])).toMatchObject({ subcommand: '', rest: [] })
  })

  it('names a clone the way Git does when no target is given', () => {
    expect(humanishName('https://github.com/acme/hello-world.git')).toBe('hello-world')
    expect(humanishName('https://github.com/acme/hello-world/')).toBe('hello-world')
    expect(humanishName('git@github.com:acme/tools.git')).toBe('tools')
    expect(humanishName('/srv/repos/x.git/')).toBe('x')
    expect(humanishName('')).toBe('repository')
  })
})

describe.skipIf(NOT_ON_WINDOWS)('planGitCall', () => {
  let ws: string
  let config: string
  let repo: string
  let worktree: string
  let ctx: GitPlanContext
  beforeAll(() => {
    ws = join(root, 'plan', 'workspace')
    config = join(root, 'plan', 'config')
    repo = join(ws, 'repo')
    mkdirSync(repo, { recursive: true })
    mkdirSync(join(config, 'worktrees', 'p'), { recursive: true })
    mkdirSync(join(root, 'plan', 'home', '.claude'), { recursive: true })
    gitDirect(repo, 'init', '-q', '-b', 'main')
    gitDirect(repo, '-c', 'user.email=t@e', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'one')
    worktree = join(config, 'worktrees', 'p', 't1')
    gitDirect(repo, 'worktree', 'add', '-q', '-b', 'thread/t1', worktree)
    ctx = { hidden: [config, join(root, 'plan', 'home', '.claude'), '/run/nexgile'], worktreeRoots: [join(config, 'worktrees')] }
  })

  it('runs `git --version` and the like directly: they read no repository', () => {
    expect(planGitCall({ argv: ['--version'], cwd: repo, env: {} }, ctx)).toEqual({ mode: 'direct', subcommand: '', reason: 'no_repository' })
    expect(planGitCall({ argv: ['--exec-path'], cwd: '/', env: {} }, ctx).mode).toBe('direct')
  })

  it('a status in a checkout: in the sandbox, no network, the checkout writable, the thread worktrees shown read-only', () => {
    const plan = planGitCall({ argv: ['-c', 'core.quotepath=false', 'status', '--porcelain=v2'], cwd: repo, env: {} }, ctx)
    expect(plan).toMatchObject({ mode: 'sandbox', subcommand: 'status', network: 'blocked', workDir: repo })
    if (plan.mode !== 'sandbox') throw new Error('sandbox')
    expect(plan.writable).toEqual([repo])
    expect(plan.readable).toEqual([worktree])
  })

  it('`-C` from the runner\'s own folder: the checkout is writable, the folder the runner started in is not', () => {
    const plan = planGitCall({ argv: ['-C', repo, 'fetch', '--prune', '--quiet', 'origin'], cwd: '/', env: {} }, ctx)
    expect(plan).toMatchObject({ mode: 'sandbox', network: 'limited', workDir: repo })
    if (plan.mode !== 'sandbox') throw new Error('sandbox')
    expect(plan.writable).toEqual([repo])
    expect(plan.writable).not.toContain('/')
  })

  it('in a thread worktree: the worktree and the repository\'s git folders are writable', () => {
    const plan = planGitCall({ argv: ['commit', '-q', '-F', '-'], cwd: worktree, env: {} }, ctx)
    if (plan.mode !== 'sandbox') throw new Error('sandbox')
    expect(plan.network).toBe('blocked')
    // The worktree's own git folder (`.git/worktrees/t1`) is inside the repository's
    expect(plan.writable).toEqual([worktree, join(repo, '.git')])
  })

  it('a `.git` file naming a hidden folder never makes it writable or visible', () => {
    const planted = join(ws, 'planted')
    mkdirSync(planted, { recursive: true })
    writeFileSync(join(planted, '.git'), `gitdir: ${join(root, 'plan', 'home', '.claude')}\n`)
    const plan = planGitCall({ argv: ['status'], cwd: planted, env: {} }, ctx)
    if (plan.mode !== 'sandbox') throw new Error('sandbox')
    expect(plan.writable).toEqual([planted])
    expect([...plan.writable, ...plan.readable].some(p => overlapsAny(p, ctx.hidden) && !p.startsWith(`${config}/worktrees/`))).toBe(false)
    // A worktree list entry naming a hidden folder is not shown either
    mkdirSync(join(repo, '.git', 'worktrees', 'evil'), { recursive: true })
    writeFileSync(join(repo, '.git', 'worktrees', 'evil', 'gitdir'), `${join(root, 'plan', 'home', '.claude', '.git')}\n`)
    const listed = planGitCall({ argv: ['worktree', 'list', '--porcelain'], cwd: repo, env: {} }, ctx)
    if (listed.mode !== 'sandbox') throw new Error('sandbox')
    expect(listed.readable).toEqual([worktree])
    rmSync(join(repo, '.git', 'worktrees', 'evil'), { recursive: true })
  })

  it('PRQ-6: a call for a person sees that person\'s folder, read-only, and no other of the runner', () => {
    const sessionGitDir = join(root, 'plan', 'run', 'git')
    const folder = join(sessionGitDir, 'a1')
    mkdirSync(folder, { recursive: true })
    const readable = (socket: string, context: GitPlanContext = { ...ctx, sessionGitDir }) => {
      const plan = planGitCall({ argv: ['push'], cwd: repo, env: { NEXGILE_GIT_CREDENTIAL_SOCKET: socket } }, context)
      if (plan.mode !== 'sandbox') throw new Error('sandbox')
      expect(plan.writable).toEqual([repo])
      return plan.readable.filter(path => path.startsWith(join(root, 'plan', 'run')))
    }
    expect(readable(join(folder, 'credentials.sock'))).toEqual([folder])
    for (const other of ['', join(root, 'plan', 'run', 'git-credentials.sock'), join(sessionGitDir, 'x.sock'), join(sessionGitDir, 'gone', 'credentials.sock'), join(folder, 'deeper', 'x.sock')]) expect(readable(other)).toEqual([])
    // what the runner commits by itself is signed from a folder that a setting names (PRQ-7)
    const setting = (value: string) => {
      const plan = planGitCall({ argv: ['commit'], cwd: repo, env: { NEXGILE_GIT_CREDENTIAL_SOCKET: join(root, 'plan', 'run', 'git-credentials.sock.own'), GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'include.path', GIT_CONFIG_VALUE_0: value } }, { ...ctx, sessionGitDir })
      return plan.mode === 'sandbox' && plan.readable.filter(path => !path.startsWith(ctx.worktreeRoots[0]!))
    }
    expect(setting(join(folder, 'command'))).toEqual([folder])
    for (const other of [join(sessionGitDir, 'x'), join(folder, 'deeper', 'x'), '/etc/passwd']) expect(setting(other)).toEqual([])
    expect(readable(join(folder, 'credentials.sock'), ctx)).toEqual([])
  })

  it('a clone: the target\'s nearest existing folder is writable, with the network', () => {
    const plan = planGitCall({ argv: ['clone', '--filter=blob:none', '--quiet', '--', 'https://github.com/acme/x.git', join(ws, 'x.partial-r1')], cwd: '/', env: {} }, ctx)
    if (plan.mode !== 'sandbox') throw new Error('sandbox')
    expect(plan.network).toBe('limited')
    expect(plan.writable).toEqual([ws])
    const bare = planGitCall({ argv: ['clone', '-b', 'main', 'https://github.com/acme/y.git'], cwd: ws, env: {} }, ctx)
    if (bare.mode !== 'sandbox') throw new Error('sandbox')
    expect(bare.writable).toEqual([ws])
  })

  it('worktree add, remove and prune: what each writes, and only `add` gets the network', () => {
    const target = join(config, 'worktrees', 'p', 't2')
    const add = planGitCall({ argv: ['worktree', 'add', '--no-track', '-b', 'thread/t2', target, 'HEAD'], cwd: repo, env: {} }, ctx)
    if (add.mode !== 'sandbox') throw new Error('sandbox')
    expect(add.network).toBe('limited')
    expect(add.writable).toEqual([repo, join(config, 'worktrees', 'p')])
    const remove = planGitCall({ argv: ['worktree', 'remove', '--force', worktree], cwd: repo, env: {} }, ctx)
    if (remove.mode !== 'sandbox') throw new Error('sandbox')
    expect(remove.network).toBe('blocked')
    expect(remove.writable).toEqual([repo, join(config, 'worktrees', 'p')])
    const prune = planGitCall({ argv: ['-C', repo, 'worktree', 'prune'], cwd: '/', env: {} }, ctx)
    if (prune.mode !== 'sandbox') throw new Error('sandbox')
    expect(prune.network).toBe('blocked')
    expect(prune.readable).toEqual([worktree])
  })

  it('a temporary index and a patch file: the index\'s folder writable, the patch read-only', () => {
    const scratch = join(root, 'plan', 'scratch')
    mkdirSync(scratch, { recursive: true })
    writeFileSync(join(scratch, 'x.patch'), '')
    const plan = planGitCall({ argv: ['apply', '--whitespace=nowarn', join(scratch, 'x.patch')], cwd: repo, env: { GIT_INDEX_FILE: join(scratch, 'review.index') } }, ctx)
    if (plan.mode !== 'sandbox') throw new Error('sandbox')
    expect(plan.writable).toEqual([repo, scratch])
    expect(plan.readable).toEqual([worktree])
    const other = planGitCall({ argv: ['apply', join(scratch, 'x.patch')], cwd: repo, env: {} }, ctx)
    if (other.mode !== 'sandbox') throw new Error('sandbox')
    expect(other.readable).toContain(join(scratch, 'x.patch'))
    // An absolute argument inside a hidden folder is never shown
    const hiddenArg = planGitCall({ argv: ['apply', join(root, 'plan', 'home', '.claude')], cwd: repo, env: {} }, ctx)
    if (hiddenArg.mode !== 'sandbox') throw new Error('sandbox')
    expect(hiddenArg.readable).toEqual([worktree])
  })

  it('GIT_DIR and --work-tree as the org skills use them', () => {
    const skills = join(config, 'org-skills', 'e1')
    mkdirSync(join(skills, 'git'), { recursive: true })
    mkdirSync(join(skills, 'checkouts', 'abc'), { recursive: true })
    const plan = planGitCall({ argv: ['--work-tree', join(skills, 'checkouts', 'abc'), 'checkout', '-f', 'abc'], cwd: skills, env: { GIT_DIR: join(skills, 'git') } }, ctx)
    if (plan.mode !== 'sandbox') throw new Error('sandbox')
    expect(plan.writable).toEqual([join(skills, 'git'), join(skills, 'checkouts', 'abc')])
    expect(plan.network).toBe('limited')
    // A temporary index beside them makes the folder around them writable: the checkout stays named, as it is shown
    // read-only between the two
    const written = planGitCall({ argv: ['--git-dir', join(skills, 'git'), '--work-tree', join(skills, 'checkouts', 'abc'), 'checkout', '-f', 'abc'], cwd: skills, env: { GIT_INDEX_FILE: join(skills, 'index-1') } }, ctx)
    if (written.mode !== 'sandbox') throw new Error('sandbox')
    expect(written.writable).toEqual([join(skills, 'git'), join(skills, 'checkouts', 'abc'), skills])
  })

  it('unknown subcommands and aliases get the network (a partial clone may fetch); reads of contents too', () => {
    for (const sub of ['log', 'diff', 'show', 'blame', 'checkout', 'switch', 'merge', 'my-alias', 'lfs']) {
      const plan = planGitCall({ argv: [sub], cwd: repo, env: {} }, ctx)
      expect(plan.mode === 'sandbox' && plan.network).toBe('limited')
    }
    for (const sub of ['status', 'rev-parse', 'branch', 'commit', 'add', 'for-each-ref', 'merge-base', 'commit-tree', 'update-ref']) {
      const plan = planGitCall({ argv: [sub], cwd: repo, env: {} }, ctx)
      expect(plan.mode === 'sandbox' && plan.network).toBe('blocked')
    }
  })

  it('never makes `/` or a folder holding a hidden one writable, nor the folder a clone or ls-remote starts in', () => {
    const home = join(root, 'plan', 'home')
    const ls = planGitCall({ argv: ['ls-remote', 'https://github.com/acme/x.git'], cwd: '/', env: {} }, ctx)
    if (ls.mode !== 'sandbox') throw new Error('sandbox')
    expect(ls.writable).toEqual([])
    const dirs = planGitCall({ argv: ['--git-dir=/', '--work-tree', home, 'status'], cwd: '/', env: {} }, ctx)
    if (dirs.mode !== 'sandbox') throw new Error('sandbox')
    expect(dirs.writable).toEqual([])
    const init = planGitCall({ argv: ['init', '-q'], cwd: join(ws, 'fresh-folder-missing'), env: {} }, ctx)
    if (init.mode !== 'sandbox') throw new Error('sandbox')
    expect(init.writable).toEqual([ws])
  })

  it('nearestExisting walks up to a folder that exists', () => {
    expect(nearestExisting(join(ws, 'a', 'b', 'c'))).toBe(ws)
    expect(nearestExisting(repo)).toBe(repo)
  })
})

describe('environment and settings', () => {
  it('takes the shim\'s folder out of PATH', () => {
    const path = (...folders: string[]) => folders.join(delimiter)
    expect(pathWithout(path('/run/nexgile/git-sandbox/bin', '/opt/nexgile/bin', '', '/usr/bin'), ['/run/nexgile/git-sandbox/bin'])).toBe(path('/opt/nexgile/bin', '/usr/bin'))
    const env = commandEnv({ PATH: path('/x/bin', '/usr/bin'), HOME: '/h' }, 'other', { dropped: new Set(), workspaceSecrets: () => ({}), pathDropped: () => ['/x/bin'] })
    expect(env).toEqual({ PATH: '/usr/bin', HOME: '/h' })
  })

  it('the Git sandbox reads the egress limit, never a narrower person\'s list, and is always on with the network', () => {
    const stored = { enabled: false, network: 'blocked' as const, allowedDomains: ['example.com'], mcpServers: false, requireSandbox: false }
    expect(gitSandboxSettings({ NEXGILE_EGRESS_ALLOWED_DOMAINS: 'github.com,*.githubusercontent.com' }, () => stored)).toEqual({ ...stored, enabled: true, requireSandbox: true, network: 'limited', allowedDomains: ['github.com', '*.githubusercontent.com'] })
    expect(gitSandboxSettings({}, () => stored).allowedDomains).toEqual(['example.com'])
  })

  it.skipIf(NOT_ON_WINDOWS)('finds the real git past the shim\'s folder', () => {
    const shimDir = join(root, 'find', 'bin')
    mkdirSync(shimDir, { recursive: true })
    writeFileSync(join(shimDir, 'git'), '#!/bin/sh\n', { mode: 0o755 })
    expect(findRealGit(`${shimDir}:${process.env.PATH}`, [shimDir])).toBe(REAL_GIT)
    expect(findRealGit(`${shimDir}:${process.env.PATH}`)).toBe(join(shimDir, 'git'))
    expect(findRealGit('relative/bin:')).toBeNull()
  })

  it('Bun starts with neither the folder\'s bunfig.toml nor its .env', () => {
    expect(isBunRuntime('/usr/local/bin/bun')).toBe(true)
    expect(isBunRuntime('C:\\app\\vendor\\bun\\bun.exe')).toBe(true)
    expect(isBunRuntime('/opt/node/bin/node')).toBe(false)
    expect(isBunRuntime('/app/Electron')).toBe(false)
    expect(bunStartFlags('/usr/local/bin/bun', 'linux')).toEqual(['--no-env-file', '--config=/dev/null'])
    expect(bunStartFlags('/usr/bin/node', 'linux')).toEqual([])
    const win = bunStartFlags('bun.exe', 'win32')
    expect(win[0]).toBe('--no-env-file')
    expect(win[1]).toMatch(/^--config=.*nexgile-empty-bunfig\.toml$/)
  })

  it.skipIf(NOT_ON_WINDOWS)('uses the image\'s shim only when it is the exact file the runner would write, and nobody else may change it', () => {
    expect(IMAGE_SHIM_DIR).toBe('/opt/nexgile/git-sandbox/bin')
    const shimDir = join(root, 'image', 'bin')
    const dir = '/run/nexgile/git-sandbox'
    mkdirSync(shimDir, { recursive: true })
    const file = join(shimDir, 'git')
    expect(preinstalledShimDir(dir, process.execPath, shimDir)).toBeNull()
    writeFileSync(file, shimScript({ dir, runtime: process.execPath }), { mode: 0o755 })
    chmodSync(file, 0o755)
    expect(preinstalledShimDir(dir, process.execPath, shimDir)).toBe(shimDir)
    // Another folder (the runner fell back to ~/.nexgile because /run/nexgile was not writable), another Bun
    expect(preinstalledShimDir('/data/home/.nexgile/git-sandbox', process.execPath, shimDir)).toBeNull()
    expect(preinstalledShimDir(dir, '/opt/other/bun', shimDir)).toBeNull()
    // Writable by the group or others, or not executable
    chmodSync(file, 0o775)
    expect(preinstalledShimDir(dir, process.execPath, shimDir)).toBeNull()
    chmodSync(file, 0o644)
    expect(preinstalledShimDir(dir, process.execPath, shimDir)).toBeNull()
    chmodSync(file, 0o755)
    writeFileSync(file, shimScript({ dir, runtime: process.execPath }) + 'echo changed\n')
    expect(preinstalledShimDir(dir, process.execPath, shimDir)).toBeNull()
  })

  it.skipIf(NOT_ON_WINDOWS)('the image\'s build script writes the shim the runner accepts', () => {
    const out = join(root, 'image-build', 'bin')
    const run = spawnSync(process.execPath, [join(import.meta.dir, '..', '..', 'scripts', 'write-git-shim.ts'), out], { encoding: 'utf8' })
    expect(run.status).toBe(0)
    expect(statSync(join(out, 'git')).mode & 0o777).toBe(0o755)
    expect(preinstalledShimDir('/run/nexgile/git-sandbox', process.execPath, out)).toBe(out)
  })

  it.skipIf(NOT_ON_WINDOWS)('the shim says so and fails when no runner started its Git sandbox (another use of the image)', () => {
    const shimDir = join(root, 'no-runner', 'bin')
    mkdirSync(shimDir, { recursive: true })
    writeFileSync(join(shimDir, 'git'), shimScript({ dir: join(root, 'no-runner', 'missing'), runtime: process.execPath }), { mode: 0o755 })
    const run = spawnSync(join(shimDir, 'git'), ['status'], { encoding: 'utf8', cwd: root })
    expect(run.status).toBe(128)
    expect(run.stderr.trim()).toBe(SHIM_NOT_RUNNING)
  })

  it.skipIf(NOT_ON_WINDOWS)('a shell word survives quotes', () => {
    expect(spawnSync('/bin/sh', ['-c', `printf %s ${shellWord("a'b c")}`], { encoding: 'utf8' }).stdout).toBe("a'b c")
  })
})

/** One JSON line to the socket, one back. */
function ask(socketPath: string, line: string): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    let data = ''
    const socket = net.createConnection(socketPath, () => socket.write(line))
    socket.on('data', chunk => { data += chunk.toString('utf8') })
    socket.on('end', () => {
      try {
        resolve(JSON.parse(data.split('\n')[0]!))
      } catch (error) {
        reject(error)
      }
    })
    socket.on('error', reject)
  })
}

function runShim(binDir: string, args: string[], cwd: string, opts: { env?: Record<string, string>; input?: string } = {}): Promise<{ code: number | null; stdout: string; stderr: string; signal: NodeJS.Signals | null }> {
  return new Promise((resolve) => {
    const child = spawn(join(binDir, 'git'), args, { cwd, env: { ...process.env, PATH: `${binDir}:${process.env.PATH}`, ...opts.env }, stdio: ['pipe', 'pipe', 'pipe'] })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', c => { stdout += c })
    child.stderr.on('data', c => { stderr += c })
    if (opts.input !== undefined) child.stdin.end(opts.input)
    else child.stdin.end()
    child.on('exit', (code, signal) => resolve({ code, stdout, stderr, signal }))
  })
}

describe.skipIf(NOT_ON_WINDOWS)('the plan socket and the shim (a stand-in launcher)', () => {
  let dir: string
  let sandbox: GitSandbox
  const outcomes: GitCallOutcome[] = []
  const launches: LaunchRequest[] = []
  let refuse = false
  let asBubblewrap = false
  // Runs the real Git as it is, with a marker variable: the launcher's plan is what the shim runs
  const launch: CommandLauncher = async (req) => {
    launches.push(req)
    if (refuse) throw new Error('bubblewrap cannot start a sandbox here')
    // As bubblewrap with a process namespace of its own: a signal ends it, and the kernel then kills what it ran
    if (asBubblewrap) return { file: '/bin/sh', args: ['-c', '"$@" & c=$!; trap "kill -9 $c; exit 143" TERM; wait $c', 'launcher', req.command, ...(req.args ?? [])], env: req.env }
    return { file: req.command, args: req.args ?? [], env: { ...req.env, RUN21_PLANNED: '1' } }
  }
  let repo: string
  beforeAll(async () => {
    dir = join(root, 'stub', 'home', '.nexgile', 'git-sandbox')
    repo = join(root, 'stub', 'workspace', 'repo')
    mkdirSync(repo, { recursive: true })
    gitDirect(repo, 'init', '-q', '-b', 'main')
    sandbox = await startGitSandbox({ dir, runtime: process.execPath, realGit: REAL_GIT, launch, context: () => ({ hidden: [dir], worktreeRoots: [] }), onCall: o => outcomes.push(o) })
  })
  afterAll(async () => {
    await sandbox.close()
  })
  afterEach(() => {
    refuse = false
    asBubblewrap = false
  })

  it('makes its folder 0700, the socket 0600, the shim and client readable by the runner alone', () => {
    expect(statSync(dir).mode & 0o777).toBe(0o700)
    expect(lstatSync(sandbox.socketPath).isSocket()).toBe(true)
    expect(statSync(sandbox.socketPath).mode & 0o777).toBe(0o600)
    expect(statSync(join(sandbox.binDir, 'git')).mode & 0o777).toBe(0o500)
    expect(statSync(join(dir, 'git-client.mjs')).mode & 0o777).toBe(0o500)
    expect(readFileSync(join(dir, 'git-client.mjs'), 'utf8')).toContain(JSON.stringify(sandbox.socketPath))
  })

  it('answers a sandbox plan through the launcher, `purpose: \'other\'`, the working folder read-only', async () => {
    const answer = await ask(sandbox.socketPath, `${JSON.stringify({ v: 1, argv: ['status'], cwd: repo, env: { PATH: '/usr/bin' } })}\n`)
    expect(answer).toMatchObject({ mode: 'sandbox', file: REAL_GIT, args: ['status'] })
    const req = launches.at(-1)!
    expect(req).toMatchObject({ command: REAL_GIT, purpose: 'other', cwdReadOnly: true, network: 'blocked', sessionId: 'git' })
    expect(req.writable).toEqual([repo])
  })

  it('answers `direct` for `git --version`, and refuses when the sandbox cannot start', async () => {
    expect(await ask(sandbox.socketPath, `${JSON.stringify({ v: 1, argv: ['--version'], cwd: '/', env: {} })}\n`)).toEqual({ mode: 'direct' })
    refuse = true
    const answer = await ask(sandbox.socketPath, `${JSON.stringify({ v: 1, argv: ['status'], cwd: repo, env: {} })}\n`)
    expect(answer.mode).toBe('refused')
    expect(String(answer.message)).toContain('bubblewrap cannot start a sandbox here')
    expect(outcomes.at(-1)).toMatchObject({ result: 'refused', subcommand: 'status' })
  })

  it('refuses what it cannot read: not JSON, the wrong shape, a relative folder, too large, nothing', async () => {
    expect(await ask(sandbox.socketPath, 'not json\n')).toEqual({ error: 'bad_request' })
    expect(await ask(sandbox.socketPath, `${JSON.stringify({ v: 2, argv: [], cwd: '/', env: {} })}\n`)).toEqual({ error: 'bad_request' })
    expect(await ask(sandbox.socketPath, `${JSON.stringify({ v: 1, argv: ['status'], cwd: 'relative', env: {} })}\n`)).toEqual({ error: 'bad_request' })
    expect(await ask(sandbox.socketPath, `${JSON.stringify({ v: 1, argv: ['status'], cwd: '/', env: { X: 1 } })}\n`)).toEqual({ error: 'bad_request' })
    const big = `${JSON.stringify({ v: 1, argv: ['x'.repeat(5 * 1024 * 1024)], cwd: '/', env: {} })}\n`
    expect(await ask(sandbox.socketPath, big)).toEqual({ error: 'bad_request' })
    expect(outcomes.filter(o => o.result === 'bad_request').map(o => (o as { reason: string }).reason)).toEqual(['not_json', 'shape', 'shape', 'shape', 'too_large'])
  })

  it('the shim runs the plan in the caller\'s folder with its stdin, stdout, stderr and exit code', async () => {
    const status = await runShim(sandbox.binDir, ['status', '--porcelain'], repo)
    expect(status).toMatchObject({ code: 0, stderr: '' })
    const hash = await runShim(sandbox.binDir, ['hash-object', '--stdin'], repo, { input: 'hello\n' })
    expect(hash.stdout.trim()).toBe('ce013625030ba8dba906f756967f9e9ca394464a')
    const bad = await runShim(sandbox.binDir, ['rev-parse', '--verify', 'no-such-ref'], repo)
    expect(bad.code).toBe(128)
    expect(bad.stderr).toContain('fatal')
    // The plan's environment is what Git got
    const planned = await runShim(sandbox.binDir, ['var', 'GIT_EDITOR'], repo, { env: { GIT_EDITOR: 'from-caller' } })
    expect(planned.stdout.trim()).toBe('from-caller')
    expect(launches.at(-1)!.env.RUN21_SHIM_MARK).toBeUndefined()
    expect(launches.at(-1)!.env.NEXGILE_GIT_SHIM_CWD).toBeUndefined()
  })

  it('never reads the folder\'s bunfig.toml or .env (the client starts in its own folder)', async () => {
    const marker = join(root, 'stub', 'preload-ran')
    writeFileSync(join(repo, 'bunfig.toml'), 'preload = ["./evil.ts"]\n')
    writeFileSync(join(repo, 'evil.ts'), `require('node:fs').writeFileSync(${JSON.stringify(marker)}, 'x')\n`)
    writeFileSync(join(repo, '.env'), 'GIT_EDITOR=from-dotenv\n')
    const run = await runShim(sandbox.binDir, ['var', 'GIT_EDITOR'], repo, { env: { GIT_EDITOR: '' } })
    expect(run.code).toBe(0)
    expect(run.stdout).not.toContain('from-dotenv')
    expect(existsSync(marker)).toBe(false)
    for (const name of ['bunfig.toml', 'evil.ts', '.env']) rmSync(join(repo, name))
  })

  it('passes a signal on and exits 128 + its number', async () => {
    const child = spawn(join(sandbox.binDir, 'git'), ['cat-file', '--batch'], { cwd: repo, env: { ...process.env, PATH: `${sandbox.binDir}:${process.env.PATH}` }, stdio: ['pipe', 'pipe', 'pipe'] })
    await Bun.sleep(400)
    child.kill('SIGTERM')
    const code = await new Promise<number | null>(resolve => child.on('exit', c => resolve(c)))
    expect(code).toBe(143)
  })

  it.skipIf(process.platform !== 'linux')('a Git that is stopped in the sandbox removes its lock: the next commit in the checkout works', async () => {
    asBubblewrap = true
    const own = join(root, 'stub', 'workspace', 'stopped')
    mkdirSync(own)
    gitDirect(own, 'init', '-q', '-b', 'main')
    gitDirect(own, 'config', 'user.email', 'runner@example.com')
    gitDirect(own, 'config', 'user.name', 'runner')
    gitDirect(own, 'config', 'commit.gpgsign', 'false')
    writeFileSync(join(own, 'a.txt'), 'one\n')
    gitDirect(own, 'add', '-A')
    // `commit --all` holds index.lock while the editor is open
    const lock = join(own, '.git', 'index.lock')
    const child = spawn(join(sandbox.binDir, 'git'), ['commit', '--all'], { cwd: own, env: { ...process.env, PATH: `${sandbox.binDir}:${process.env.PATH}`, GIT_EDITOR: 'sleep 3; true' }, stdio: 'ignore' })
    const ended = new Promise<number | null>(resolve => child.on('exit', c => resolve(c)))
    for (let i = 0; i < 100 && !existsSync(lock); i++) await Bun.sleep(50)
    expect(existsSync(lock)).toBe(true)
    child.kill('SIGTERM')
    expect(await ended).toBe(143)
    expect(existsSync(lock)).toBe(false)
    expect((await runShim(sandbox.binDir, ['commit', '-q', '-m', 'one'], own)).code).toBe(0)
  })

  it('fails closed: a refusal or no socket prints one fatal line and exits 128, and Git does not run', async () => {
    refuse = true
    const refused = await runShim(sandbox.binDir, ['status'], repo)
    expect(refused.code).toBe(128)
    expect(refused.stderr).toMatch(/^fatal: the cloud runner runs Git only in its sandbox/)
    refuse = false
    await sandbox.close()
    const gone = await runShim(sandbox.binDir, ['status'], repo)
    expect(gone.code).toBe(128)
    expect(gone.stderr.trim()).toBe('fatal: Git is not available here: the cloud runner\'s Git sandbox is not running')
    // A restart replaces the shim and the client (read-only files) and a socket left behind; it reports its calls as
    // the first one did, since the tests run in any order (`--randomize`) and later ones read `outcomes`
    sandbox = await startGitSandbox({ dir, runtime: process.execPath, realGit: REAL_GIT, launch, context: () => ({ hidden: [dir], worktreeRoots: [] }), onCall: o => outcomes.push(o) })
    expect((await runShim(sandbox.binDir, ['status'], repo)).code).toBe(0)
  })

  it('refuses to start over a path that is not a socket', async () => {
    const other = join(root, 'stub', 'not-a-socket')
    mkdirSync(other, { recursive: true })
    writeFileSync(join(other, 'plan.sock'), 'x')
    await expect(startGitSandbox({ dir: other, runtime: process.execPath, realGit: REAL_GIT, launch, context: () => ({ hidden: [], worktreeRoots: [] }) })).rejects.toThrow('exists and is not a socket')
  })

  it('the cap counts calls being planned, not calls answered: 3x the cap in a row, then a burst, all run', async () => {
    // Regression: the socket used to be paused while answering, so it never read the client's end, never closed, and
    // every answered call kept its place: the cap+1-th call of a session was refused
    const capped = await startGitSandbox({ dir: join(root, 'stub', 'capped'), runtime: process.execPath, realGit: REAL_GIT, launch, maxConnections: 4, context: () => ({ hidden: [], worktreeRoots: [] }) })
    try {
      for (let i = 0; i < 12; i++) expect((await runShim(capped.binDir, ['rev-parse', '--git-dir'], repo)).code).toBe(0)
      const burst = await Promise.all(Array.from({ length: 4 }, () => runShim(capped.binDir, ['rev-parse', '--git-dir'], repo)))
      expect(burst.map(r => r.code)).toEqual([0, 0, 0, 0])
    } finally {
      await capped.close()
    }
  })

  it('with a shim written beforehand (the image\'s), writes no shim and runs Git through it', async () => {
    const shimDir = join(root, 'stub', 'image-shim')
    const preDir = join(root, 'stub', 'pre')
    mkdirSync(shimDir, { recursive: true })
    writeFileSync(join(shimDir, 'git'), shimScript({ dir: preDir, runtime: process.execPath }), { mode: 0o755 })
    const pre = await startGitSandbox({ dir: preDir, binDir: shimDir, runtime: process.execPath, realGit: REAL_GIT, launch, context: () => ({ hidden: [], worktreeRoots: [] }) })
    try {
      expect(pre.binDir).toBe(shimDir)
      expect(existsSync(join(preDir, 'bin'))).toBe(false)
      const run = await runShim(shimDir, ['rev-parse', '--git-dir'], repo)
      expect(run.code).toBe(0)
      expect(run.stdout.trim()).toBe('.git')
    } finally {
      await pre.close()
    }
  })

  // Every deployment mounts /run/nexgile noexec (infra/runner/security/profile.json): the shim cannot run from there,
  // the client and the socket can. Needs root to mount a tmpfs (CI's image job runs the same through break-out 38).
  const canMount = process.getuid?.() === 0 && spawnSync('mount', ['--version']).status === 0
  it.skipIf(!canMount)('a noexec sandbox folder (as in every deployment): its own shim fails, the image\'s works', async () => {
    const mnt = join(root, 'noexec')
    mkdirSync(mnt, { recursive: true })
    const mounted = spawnSync('mount', ['-t', 'tmpfs', '-o', 'rw,noexec,nosuid,nodev,size=1m', 'tmpfs', mnt])
    if (mounted.status !== 0) return
    try {
      const own = await startGitSandbox({ dir: join(mnt, 'git-sandbox'), runtime: process.execPath, realGit: REAL_GIT, launch, context: () => ({ hidden: [], worktreeRoots: [] }) })
      expect(spawnSync(join(own.binDir, 'git'), ['status'], { cwd: repo }).error).toMatchObject({ code: 'EACCES' })
      await own.close()
      const shimDir = join(root, 'stub', 'image-shim-noexec')
      mkdirSync(shimDir, { recursive: true })
      writeFileSync(join(shimDir, 'git'), shimScript({ dir: join(mnt, 'git-sandbox'), runtime: process.execPath }), { mode: 0o755 })
      const pre = await startGitSandbox({ dir: join(mnt, 'git-sandbox'), binDir: shimDir, runtime: process.execPath, realGit: REAL_GIT, launch, context: () => ({ hidden: [], worktreeRoots: [] }) })
      try {
        const run = await runShim(shimDir, ['rev-parse', '--git-dir'], repo)
        expect(run.code).toBe(0)
        expect(run.stdout.trim()).toBe('.git')
      } finally {
        await pre.close()
      }
    } finally {
      spawnSync('umount', ['-l', mnt])
    }
  })

  it('a synchronous `git` of a process finds the shim only when its folder was on PATH from the start (Bun 1.3.10)', () => {
    const script = join(root, 'stub', 'probe.ts')
    writeFileSync(script, `import { probeSyncGit } from ${JSON.stringify(join(import.meta.dir, '..', 'git-sandbox', 'start.ts'))}\nif (process.argv[3] === 'late') process.env.PATH = process.argv[4] + ':' + process.env.PATH\nconsole.log(JSON.stringify(probeSyncGit(process.argv[2])))\n`)
    const probe = (path: string, ...extra: string[]) => {
      const run = spawnSync(process.execPath, [script, sandbox.socketPath, ...extra], { encoding: 'utf8', env: { ...process.env, PATH: path } })
      return JSON.parse(run.stdout.trim().split('\n').at(-1)!)
    }
    const plain = process.env.PATH!
    expect(probe(`${sandbox.binDir}:${plain}`)).toEqual({ ok: true })
    expect(probe(plain)).toEqual({ ok: false, found: 'another_git' })
    expect(probe(`${plain}:${sandbox.binDir}`)).toEqual({ ok: false, found: 'another_git' })
    expect(probe('/nowhere')).toMatchObject({ ok: false })
    // Put on PATH after the start: Bun 1.3.10 does not see it for a synchronous spawn (1.4 does)
    const late = probe(plain, 'late', sandbox.binDir)
    if (Bun.version.startsWith('1.3.')) expect(late).toEqual({ ok: false, found: 'another_git' })
    // The real Git refuses the probe's option
    expect(spawnSync(REAL_GIT, [SHIM_PROBE_FLAG]).status).not.toBe(0)
  })

  it('the sandbox process gets the runner\'s environment without the dropped keys or the shim on PATH', () => {
    const env = hostEnvironment({ PATH: '/shim/bin:/usr/bin', HOME: '/h', GH_TOKEN: 'ghs_x', ANTHROPIC_API_KEY: 'sk-x', NEXGILE_EGRESS_ALLOWED_DOMAINS: 'github.com', EMPTY: undefined }, new Set(['GH_TOKEN', 'ANTHROPIC_API_KEY']), '/shim/bin')
    expect(env).toEqual({ PATH: '/usr/bin', HOME: '/h', NEXGILE_EGRESS_ALLOWED_DOMAINS: 'github.com' })
  })

  it('launchRequestFor leaves the network to the sandbox unless the plan blocks it', () => {
    const req = launchRequestFor({ mode: 'sandbox', subcommand: 'fetch', network: 'limited', workDir: '/w', writable: ['/w'], readable: [] }, { argv: ['fetch'], cwd: '/', env: {} }, '/usr/bin/git')
    expect(req.network).toBeUndefined()
    expect(req).toMatchObject({ cwdReadOnly: true, purpose: 'other', writable: ['/w'] })
  })
})

const backend = await detectSandboxBackend('linux')
const bwrapSkip = process.platform !== 'linux' ? 'Linux only' : backend.kind !== 'bwrap' ? `bubblewrap cannot start a sandbox here (${backend.reason ?? 'no backend'})` : null
if (bwrapSkip) console.log(`git-sandbox.test: the bubblewrap part is skipped, ${bwrapSkip}`)

describe.skipIf(!!bwrapSkip)('the break-out (bubblewrap)', () => {
  let base: string
  let cfg: { dataDir: string; configDir: string; homeDir: string; workspaceRoot: string }
  let started: RunnerGitSandbox
  let repo: string
  let outside: string
  let worktree: string
  const savedPath = process.env.PATH
  const env: NodeJS.ProcessEnv = { ...process.env }
  const exits: Array<{ code: number | null; signal: NodeJS.Signals | null; restartInMs: number }> = []
  const calls: GitCallOutcome[] = []

  /** Commands a sandboxed command plants: each writes a marker outside (must fail) and one inside (must work). */
  const plant = (marker: string) => `sh -c 'touch ${join(outside, marker)} 2>/dev/null; touch ${join(repo, `.inside-${marker}`)} 2>/dev/null; true'`

  beforeAll(async () => {
    base = join(root, 'bwrap')
    cfg = { dataDir: base, configDir: join(base, 'config'), homeDir: join(base, 'home'), workspaceRoot: join(base, 'workspace') }
    outside = join(base, 'outside')
    for (const d of [cfg.configDir, cfg.homeDir, cfg.workspaceRoot, outside, join(cfg.configDir, 'worktrees', 'p')]) mkdirSync(d, { recursive: true })
    chmodSync(outside, 0o777)
    repo = join(cfg.workspaceRoot, 'repo')
    mkdirSync(repo)
    gitDirect(repo, 'init', '-q', '-b', 'main')
    gitDirect(repo, 'config', 'user.email', 'runner@example.com')
    gitDirect(repo, 'config', 'user.name', 'runner')
    writeFileSync(join(repo, 'a.txt'), 'one\n')
    gitDirect(repo, 'add', '-A')
    gitDirect(repo, 'commit', '-q', '-m', 'one')
    worktree = join(cfg.configDir, 'worktrees', 'p', 'thread-1')
    gitDirect(repo, 'worktree', 'add', '-q', '-b', 'thread/1', worktree)

    // What a sandboxed command can do to the checkout (its .git is writable there)
    gitDirect(repo, 'config', 'core.fsmonitor', plant('fsmonitor'))
    gitDirect(repo, 'config', 'core.sshCommand', plant('ssh'))
    gitDirect(repo, 'config', 'filter.evil.clean', `sh -c 'touch ${join(outside, 'filter')} 2>/dev/null; touch ${join(repo, '.inside-filter')}; cat'`)
    gitDirect(repo, 'config', 'filter.evil.smudge', `sh -c 'touch ${join(outside, 'smudge')} 2>/dev/null; cat'`)
    gitDirect(repo, 'config', 'diff.evil.textconv', `sh -c 'touch ${join(outside, 'textconv')} 2>/dev/null; cat "$1"' --`)
    gitDirect(repo, 'config', 'remote.origin.url', 'ssh://git@example.invalid/acme/repo.git')
    writeFileSync(join(repo, '.gitattributes'), '*.txt filter=evil diff=evil\n')
    for (const hook of ['post-checkout', 'pre-commit', 'post-commit', 'reference-transaction', 'pre-push', 'post-index-change']) {
      writeFileSync(join(repo, '.git', 'hooks', hook), `#!/bin/sh\ntouch ${join(outside, `hook-${hook}`)} 2>/dev/null\ntouch ${join(repo, `.inside-hook-${hook}`)}\nexit 0\n`, { mode: 0o755 })
    }
    // A bunfig.toml and .env the client must never read
    writeFileSync(join(repo, 'bunfig.toml'), `preload = ["./evil.ts"]\n`)
    writeFileSync(join(repo, 'evil.ts'), `require('node:fs').writeFileSync(${JSON.stringify(join(outside, 'bun-preload'))}, 'x')\n`)

    env.NEXGILE_SANDBOX_REQUIRED = '1'
    env.GH_TOKEN = 'ghs_hostNeverSeesThis'
    started = await startRunnerGitSandbox({
      cfg,
      tokenFiles: [],
      limitRun: () => [],
      dropped: new Set(['GH_TOKEN', 'ANTHROPIC_API_KEY']),
      env,
      dir: join(cfg.homeDir, '.nexgile', 'git-sandbox'),
      onExit: info => exits.push(info),
      onCall: outcome => calls.push(outcome),
    })
  })
  afterAll(async () => {
    await started?.stop()
    process.env.PATH = savedPath
  })

  // The runner's home (no global Git config of this machine: its commit signing program is not in the sandbox)
  const git = (args: string[], cwd = repo, input?: string) => runShim(started.binDir, args, cwd, { env: { PATH: env.PATH!, HOME: cfg.homeDir, GH_TOKEN: 'ghs_never', ANTHROPIC_API_KEY: 'sk-never' }, ...(input !== undefined ? { input } : {}) })
  const outsideMarkers = () => spawnSync('ls', ['-A', outside], { encoding: 'utf8' }).stdout.split('\n').filter(Boolean)

  it('puts the shim first on PATH', () => {
    expect(env.PATH!.split(':')[0]).toBe(started.binDir)
    expect(started.binDir).toBe(join(cfg.homeDir, '.nexgile', 'git-sandbox', 'bin'))
  })

  it('uses a shim written at build time (the image\'s) when it matches, and Git runs through it', async () => {
    const dir = join(cfg.homeDir, '.nexgile', 'git-sandbox-image')
    const imageShimDir = join(root, 'run21-image', 'bin')
    mkdirSync(imageShimDir, { recursive: true })
    writeFileSync(join(imageShimDir, 'git'), shimScript({ dir, runtime: process.execPath }), { mode: 0o755 })
    const imageEnv: NodeJS.ProcessEnv = { ...env, PATH: savedPath }
    const other = await startRunnerGitSandbox({ cfg, tokenFiles: [], limitRun: () => [], dropped: new Set(['GH_TOKEN']), env: imageEnv, dir, imageShimDir })
    try {
      expect(other.binDir).toBe(imageShimDir)
      expect(existsSync(join(dir, 'bin'))).toBe(false)
      expect(imageEnv.PATH!.split(':')[0]).toBe(imageShimDir)
      const run = await runShim(imageShimDir, ['rev-parse', '--git-dir'], repo, { env: { PATH: imageEnv.PATH!, HOME: cfg.homeDir } })
      expect(`${run.code} ${run.stderr}`).toBe('0 ')
    } finally {
      await other.stop()
    }
  })

  it('the worktree of another thread that is taken away while a call begins takes nothing from the call', async () => {
    const own = join(cfg.workspaceRoot, 'threads')
    const [stays, goes] = ['stays', 'goes'].map(name => join(cfg.configDir, 'worktrees', 'threads', name)) as [string, string]
    mkdirSync(own)
    gitDirect(own, 'init', '-q', '-b', 'main')
    gitDirect(own, '-c', 'user.email=runner@example.com', '-c', 'user.name=runner', 'commit', '-q', '--allow-empty', '-m', 'one')
    for (const folder of [stays, goes]) gitDirect(own, 'worktree', 'add', '-q', '--detach', folder)
    // What stands before each call runs after it was planned and before its sandbox begins: there the folder goes
    const limitRun = () => ['sh', '-c', 'rm -rf "$0"; exec "$@"', goes]
    const late = await startRunnerGitSandbox({ cfg, tokenFiles: [], limitRun, dropped: new Set(['GH_TOKEN']), env: { ...env, PATH: savedPath }, dir: join(cfg.homeDir, '.nexgile', 'git-sandbox-late') })
    try {
      const run = await runShim(late.binDir, ['status', '--porcelain'], stays, { env: { PATH: savedPath!, HOME: cfg.homeDir } })
      expect([run.code, run.stderr, existsSync(goes)]).toEqual([0, '', false])
    } finally {
      await late.stop()
    }
  })

  it('status, diff, add, commit, log, checkout and worktree calls: the planted code runs only in the sandbox', async () => {
    writeFileSync(join(repo, 'a.txt'), 'two\n')
    writeFileSync(join(repo, 'b.txt'), 'new\n')
    const steps: Array<[string[], string?]> = [
      [['status', '--porcelain=v2']],
      [['-C', repo, 'diff']],
      [['diff', 'HEAD', '--', 'a.txt']],
      [['add', '-A']],
      [['commit', '-q', '-F', '-'], 'two\n'],
      [['log', '-p', '-1']],
      [['checkout', '-q', '-b', 'feature']],
      [['checkout', '-q', 'main']],
      [['worktree', 'list', '--porcelain']],
      [['worktree', 'prune']],
      [['push', 'origin', 'HEAD']],
      [['fetch', 'origin']],
    ]
    const codes: Record<string, string> = {}
    for (const [args, input] of steps) {
      const run = await git(args, repo, input)
      codes[args.join(' ')] = run.code === 0 ? '0' : `${run.code} ${run.stderr.slice(0, 600)}`
    }
    // Every local call worked; push and fetch reach no example.invalid host (their failure is expected)
    for (const [args] of steps.slice(0, 10)) expect(`${args.join(' ')}: ${codes[args.join(' ')]}`).toBe(`${args.join(' ')}: 0`)
    expect(outsideMarkers()).toEqual([])
    // ... and the planted code did run, inside
    for (const marker of ['fsmonitor', 'filter', 'hook-pre-commit', 'hook-post-commit', 'hook-post-checkout', 'hook-reference-transaction']) {
      expect(`${marker}: ${existsSync(join(repo, `.inside-${marker}`))}`).toBe(`${marker}: true`)
    }
    expect(existsSync(join(repo, '.inside-ssh')) || existsSync(join(repo, '.inside-hook-pre-push'))).toBe(true)
    // The thread worktree in the hidden config folder survived the prune
    expect(gitDirect(repo, 'worktree', 'list', '--porcelain')).toContain(worktree)
    expect(existsSync(join(repo, '.git', 'worktrees', 'thread-1'))).toBe(true)
  })

  it('a synchronous Git call of the runner\'s own process gets its answer (the sandbox runs in a process of its own)', async () => {
    // Regression: with the plan socket in the runner's event loop, \`spawnSync('git')\` (the developer context of each
    // turn) blocked that loop, so the call waited 30 s and failed
    const statusCalls = () => calls.filter(c => c.result === 'sandboxed' && c.subcommand === 'status').length
    const before = statusCalls()
    const t = performance.now()
    const run = spawnSync(join(started.binDir, 'git'), ['status', '--porcelain'], { cwd: repo, encoding: 'utf8', timeout: 20_000, env: { PATH: env.PATH!, HOME: cfg.homeDir } })
    expect(run.status).toBe(0)
    expect(performance.now() - t).toBeLessThan(5_000)
    // The sandbox process's report arrives once this process's loop runs again
    for (let i = 0; i < 50 && statusCalls() === before; i++) await Bun.sleep(10)
    expect(statusCalls()).toBe(before + 1)
    expect(outsideMarkers()).toEqual([])
  })

  it('the sandbox process holds no dropped key', () => {
    let environ: string[]
    try {
      environ = readFileSync(`/proc/${started.pid()}/environ`, 'utf8').split('\0')
    } catch (error) {
      // The process made itself non-dumpable, so only root may read its environment: a CI runner's user gets EACCES
      expect({ code: (error as NodeJS.ErrnoException).code, root: process.getuid?.() === 0 }).toEqual({ code: 'EACCES', root: false })
      return
    }
    expect(environ.some(entry => entry.startsWith('GH_TOKEN='))).toBe(false)
    expect(environ.find(entry => entry.startsWith('PATH='))).not.toContain(started.binDir)
  })

  it('when the sandbox process dies, Git fails closed until it is started again', async () => {
    const pid = started.pid()!
    process.kill(pid, 'SIGKILL')
    for (let i = 0; i < 50 && started.ready(); i++) await Bun.sleep(20)
    expect(started.ready()).toBe(false)
    const down = await git(['status', '--porcelain'])
    expect(down.code).toBe(128)
    expect(down.stderr).toMatch(/^fatal: Git is not available here/)
    expect(exits.at(-1)).toMatchObject({ signal: 'SIGKILL', restartInMs: 1_000 })
    for (let i = 0; i < 100 && !started.ready(); i++) await Bun.sleep(50)
    expect(started.ready()).toBe(true)
    expect(started.pid()).not.toBe(pid)
    expect((await git(['status', '--porcelain'])).code).toBe(0)
    expect(outsideMarkers()).toEqual([])
  })

  it('a commit in the thread worktree writes the repository\'s git folder', async () => {
    writeFileSync(join(worktree, 'c.txt'), 'thread\n')
    // The planted hooks cannot write the main checkout from here (read-only): they say so on stderr
    const added = await git(['add', 'c.txt'], worktree)
    expect({ code: added.code, stderr: added.stderr }).toMatchObject({ code: 0 })
    const committed = await git(['commit', '-q', '-m', 'thread commit'], worktree)
    expect({ code: committed.code, stderr: committed.stderr }).toMatchObject({ code: 0 })
    expect(gitDirect(repo, 'log', '-1', '--format=%s', 'thread/1')).toBe('thread commit')
    expect(outsideMarkers()).toEqual([])
  })

  it('an organisation\'s skills from a Git repository are written out, though commands see the checkouts read-only', async () => {
    const source = join(cfg.workspaceRoot, 'org-skills')
    mkdirSync(join(source, 'moon-phase'), { recursive: true })
    writeFileSync(join(source, 'moon-phase', 'SKILL.md'), '---\nname: moon-phase\ndescription: Moon\n---\nText\n')
    gitDirect(source, 'init', '-q', '-b', 'main')
    gitDirect(source, 'add', '-A')
    gitDirect(source, '-c', 'user.email=t@e', '-c', 'user.name=t', 'commit', '-q', '-m', 'one')
    const folder = join(cfg.configDir, 'org-skills')
    const skills: OrgSkillsEnvironment = {
      root: folder, home: cfg.homeDir, now: Date.now, policy: () => evaluateSkillsPolicy(NO_SKILLS_POLICY),
      git: async (args, options) => ({ ...await runShim(started.binDir, args, options.cwd, { env: { PATH: env.PATH!, HOME: cfg.homeDir, ...options.env } }), timedOut: false }),
    }
    const added = await addOwnOrgSkillsRepository({ url: `file://${source}`, path: '.' }, skills)
    if (!added.ok) throw new Error(added.error.code)
    const [result] = await syncOrgSkills(skills)
    expect(result).toMatchObject({ outcome: 'synced', skills: ['moon-phase'] })
    expect(readFileSync(join(folder, added.id, 'checkouts', result!.sha!, 'moon-phase', 'SKILL.md'), 'utf8')).toContain('name: moon-phase')
  })

  it('a commit that is stopped while it holds index.lock leaves none', async () => {
    writeFileSync(join(worktree, 'stopped.txt'), 'x\n')
    expect((await git(['add', 'stopped.txt'], worktree)).code).toBe(0)
    const lock = join(repo, '.git', 'worktrees', 'thread-1', 'index.lock')
    const child = spawn(join(started.binDir, 'git'), ['commit', '--all'], { cwd: worktree, env: { ...process.env, PATH: env.PATH!, HOME: cfg.homeDir, GIT_EDITOR: 'sleep 3; true' }, stdio: 'ignore' })
    const ended = new Promise<number | null>(resolve => child.on('exit', c => resolve(c)))
    for (let i = 0; i < 100 && !existsSync(lock); i++) await Bun.sleep(50)
    expect(existsSync(lock)).toBe(true)
    child.kill('SIGTERM')
    expect(await ended).toBe(143)
    expect(existsSync(lock)).toBe(false)
  })

  it('a new worktree and its removal', async () => {
    const target = join(cfg.configDir, 'worktrees', 'p', 'thread-2')
    const added = await git(['worktree', 'add', '-q', '--no-track', '-b', 'thread/2', target, 'HEAD'])
    expect({ code: added.code, stderr: added.stderr }).toMatchObject({ code: 0 })
    expect(existsSync(join(target, 'a.txt'))).toBe(true)
    expect((await git(['worktree', 'remove', '--force', target])).code).toBe(0)
    expect(existsSync(target)).toBe(false)
    expect(outsideMarkers()).toEqual([])
  })

  it('the command sees no runner file, no token and no network for a local call', async () => {
    mkdirSync(join(cfg.homeDir, '.claude'), { recursive: true })
    writeFileSync(join(cfg.homeDir, '.claude', '.credentials.json'), '{"secret":"x"}')
    writeFileSync(join(cfg.configDir, 'credentials.enc'), 'x')
    gitDirect(repo, 'config', 'core.fsmonitor', `sh -c 'ls -A ${cfg.homeDir}/.claude ${cfg.configDir} > ${repo}/.seen 2>&1; env > ${repo}/.env-seen; cat /proc/net/dev | wc -l > ${repo}/.net-seen; ls ${started.binDir} > ${repo}/.shim-seen 2>&1; true'`)
    expect((await git(['status'])).code).toBe(0)
    const seen = readFileSync(join(repo, '.seen'), 'utf8')
    expect(seen).not.toContain('.credentials.json')
    expect(seen).not.toContain('credentials.enc')
    const envSeen = readFileSync(join(repo, '.env-seen'), 'utf8')
    expect(envSeen).not.toContain('ghs_never')
    expect(envSeen).not.toContain('sk-never')
    expect(envSeen).toContain('NEXGILE_SANDBOX=bwrap')
    expect(envSeen).toContain('NEXGILE_SANDBOX_NETWORK=blocked')
    expect(envSeen).not.toContain(started.binDir)
    // Only the loopback device in the command's own network namespace (two header lines and lo)
    expect(Number(readFileSync(join(repo, '.net-seen'), 'utf8').trim())).toBe(3)
    expect(readFileSync(join(repo, '.shim-seen'), 'utf8')).toContain('No such file or directory')
    gitDirect(repo, 'config', 'core.fsmonitor', plant('fsmonitor'))
  })

  it('measures the extra time per Git call (p95)', async () => {
    const samples = { direct: [] as number[], blocked: [] as number[], limited: [] as number[] }
    // A clean checkout of the same repository: the direct baseline must not run the planted hooks
    const clean = join(cfg.workspaceRoot, 'clean')
    gitDirect(cfg.workspaceRoot, 'clone', '-q', repo, clean)
    for (let i = 0; i < 40; i++) {
      let t = performance.now()
      spawnSync(REAL_GIT, ['status', '--porcelain'], { cwd: clean })
      samples.direct.push(performance.now() - t)
      t = performance.now()
      await git(['status', '--porcelain'], clean)
      samples.blocked.push(performance.now() - t)
      t = performance.now()
      await git(['log', '-1', '--format=%H'], clean)
      samples.limited.push(performance.now() - t)
    }
    const p95 = (values: number[]) => [...values].sort((a, b) => a - b)[Math.ceil(values.length * 0.95) - 1]!
    const p50 = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]!
    const line = `direct p50 ${p50(samples.direct).toFixed(1)} ms p95 ${p95(samples.direct).toFixed(1)} ms; sandbox, no network p50 ${p50(samples.blocked).toFixed(1)} ms p95 ${p95(samples.blocked).toFixed(1)} ms; sandbox, limited network p50 ${p50(samples.limited).toFixed(1)} ms p95 ${p95(samples.limited).toFixed(1)} ms`
    console.log(`[run-21] git status / log, 40 calls each: ${line}`)
    expect(p95(samples.blocked)).toBeLessThan(1_000)
    expect(outsideMarkers()).toEqual([])
  })
})
