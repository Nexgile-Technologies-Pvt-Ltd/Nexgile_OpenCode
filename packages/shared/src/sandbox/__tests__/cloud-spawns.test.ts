/**
 * RUN-16 step 5: the engine's other spawns in the cloud.
 *
 * - A skill's `!` command goes through the runner's launcher without the runner's variables; with the forced mode on
 *   and no launcher it does not run.
 * - The variables hooks wrote are read as plain assignments in the cloud, never run.
 * - The Claude SDK's Bash sandbox lets the credential socket and the commit hooks through, and denies the CLI's
 *   credentials to its commands; on the desktop the plan is as before.
 * - The session sandbox gives a commit in a thread worktree what it needs (the repository's git folders and the
 *   commit hooks), for real under bubblewrap; on the desktop it gives nothing more.
 * - Each place that starts a script with Bun, Node or Python goes through the launcher.
 * - The Claude CLI's environment leaves out what the rule denies and keeps the connection's credentials.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { execFileSync, spawn } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { detectSandboxBackend } from '../backends.ts'
import { planClaudeSdkSandbox } from '../claude-sdk.ts'
import { setCommandEnvRule } from '../command-env.ts'
import { setCommandLauncher, type LaunchRequest } from '../command-launcher.ts'
import { SessionSandbox } from '../session-sandbox.ts'
import { normalizeSandboxSettings, SANDBOX_BASH_ENV_ENV, SANDBOX_REQUIRED_ENV, SANDBOX_TEMP_ENV } from '../settings.ts'
import { workFolder } from '../work-folders.ts'
import { runSkillShellProcess, SKILL_SHELL_NO_LAUNCHER } from '../../skills/skill-shell-process.ts'
import { forgetHookCommandEnvForTests, hookCommandEnv } from '../../hooks/env-file.ts'
import { buildClaudeSubprocessEnv, CLI_CONNECTION_ENV_KEYS } from '../../agent/options.ts'

const posix = process.platform !== 'win32'
const PLANTED: Record<string, string> = {
  NEXGILE_RUNNER_TEST_TOKEN: 'runner-token-value',
  ANTHROPIC_API_KEY: 'provider-key-value',
  GITHUB_TOKEN: 'github-token-value',
}
const RULE = (name: string) => name.startsWith('NEXGILE_RUNNER_') || CLI_CONNECTION_ENV_KEYS.has(name) || name === 'GITHUB_TOKEN'

let saved: Record<string, string | undefined> = {}
let scratch: string

beforeEach(() => {
  saved = {}
  for (const name of [...Object.keys(PLANTED), SANDBOX_REQUIRED_ENV]) saved[name] = process.env[name]
  Object.assign(process.env, PLANTED)
  delete process.env[SANDBOX_REQUIRED_ENV]
  scratch = mkdtempSync(join(tmpdir(), 'nx-run16-spawns-'))
  forgetHookCommandEnvForTests()
})

afterEach(() => {
  for (const [name, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[name]
    else process.env[name] = value
  }
  setCommandEnvRule(null)
  setCommandLauncher(null)
  rmSync(scratch, { recursive: true, force: true })
})

describe.if(posix)('a skill\'s `!` command', () => {
  it('in the cloud: through the launcher, as a shell command, without the runner\'s variables', async () => {
    setCommandEnvRule(RULE)
    const requests: LaunchRequest[] = []
    setCommandLauncher(async (req) => {
      requests.push(req)
      return { file: '/bin/sh', args: ['-c', req.command], env: { ...req.env, NEXGILE_SANDBOX: 'fake' } }
    })
    const result = await runSkillShellProcess({ command: 'echo "sandbox=$NEXGILE_SANDBOX runner=[$NEXGILE_RUNNER_TEST_TOKEN] key=[$ANTHROPIC_API_KEY] gh=[$GITHUB_TOKEN]"', cwd: scratch })
    expect(result).toEqual({ stdout: 'sandbox=fake runner=[] key=[] gh=[]\n', stderr: '', exitCode: 0 })
    expect(requests).toHaveLength(1)
    expect(requests[0]).toMatchObject({ shell: true, cwd: scratch, purpose: 'other' })
    expect(Object.keys(requests[0]!.env).filter(RULE)).toEqual([])
    expect(requests[0]!.env.PATH).toBe(process.env.PATH!)
  })

  it('a launcher that refuses: the command does not run, and its reason is the output', async () => {
    setCommandLauncher(async () => { throw new Error('The sandbox could not start: no bubblewrap.') })
    const marker = join(scratch, 'ran')
    const result = await runSkillShellProcess({ command: `touch ${marker}`, cwd: scratch })
    expect(result).toEqual({ stdout: '', stderr: 'The sandbox could not start: no bubblewrap.', exitCode: 1 })
    expect(existsSync(marker)).toBe(false)
  })

  it('with the forced mode on and no launcher, the command does not run', async () => {
    process.env[SANDBOX_REQUIRED_ENV] = '1'
    const marker = join(scratch, 'ran')
    const result = await runSkillShellProcess({ command: `touch ${marker}`, cwd: scratch })
    expect(result.exitCode).toBe(1)
    expect(result.stdout).toBe('')
    expect(result.stderr).toContain(SKILL_SHELL_NO_LAUNCHER)
    expect(existsSync(marker)).toBe(false)
  })

  it('on the desktop it runs as before, with the environment it was given', async () => {
    const result = await runSkillShellProcess({ command: 'echo "runner=[$NEXGILE_RUNNER_TEST_TOKEN] sandbox=[$NEXGILE_SANDBOX]"', cwd: scratch })
    expect(result).toEqual({ stdout: 'runner=[runner-token-value] sandbox=[]\n', stderr: '', exitCode: 0 })
  })
})

describe.if(posix)('the variables hooks wrote', () => {
  function files(session: string, cwd: string) {
    const dir = join(scratch, 'hook-env')
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'session.sh'), session)
    writeFileSync(join(dir, 'cwd.sh'), cwd)
    return dir
  }

  it('in the cloud: plain assignments are read, never run', async () => {
    const dir = files("export FROM_HOOK=yes\nDEPS='a b'\n", '# moved\nexport IN_CWD=/work/sub\n')
    const env = await hookCommandEnv(dir, scratch, { forcedEnv: { [SANDBOX_REQUIRED_ENV]: '1' } })
    expect(env).toEqual({ set: { FROM_HOOK: 'yes', DEPS: 'a b', IN_CWD: '/work/sub' }, unset: [] })
  })

  it('in the cloud: a file that needs a shell gives nothing, and its code never runs here', async () => {
    const marker = join(scratch, 'ran-outside')
    const dir = files('export FROM_HOOK=yes\n', `touch ${marker}; export X=$(id -u)\n`)
    const env = await hookCommandEnv(dir, scratch, { forcedEnv: { [SANDBOX_REQUIRED_ENV]: '1' } })
    expect(env).toBeUndefined()
    expect(existsSync(marker)).toBe(false)
  })

  it('on the desktop the files run in bash, as before', async () => {
    const marker = join(scratch, 'ran-here')
    const dir = files('export FROM_HOOK=yes\n', `touch ${marker}; export X=computed\n`)
    const env = await hookCommandEnv(dir, scratch, { baseEnv: { PATH: process.env.PATH }, forcedEnv: {} })
    expect(env?.set).toMatchObject({ FROM_HOOK: 'yes', X: 'computed' })
    expect(existsSync(marker)).toBe(true)
  })
})

describe('a script with Bun, Node or Python', () => {
  it('starts through the launcher wherever one is started: what an agent can write never runs beside the runner', () => {
    const packages = resolve(import.meta.dir, '../../../..')
    const starts = [...new Bun.Glob('{shared,server-core,session-tools-core}/src/**/*.ts').scanSync(packages)]
      .filter(file => !/\.test\.ts$|__tests__/.test(file))
      .map(file => ({ file, code: readFileSync(join(packages, file), 'utf8') }))
      .filter(({ code }) => /(?<!function )\bresolveScriptRuntime\(/.test(code))
    expect(starts.length).toBeGreaterThanOrEqual(6)
    // the one place that starts the scripts of transform_data and script_sandbox
    expect(starts.map(({ file }) => file.replaceAll('\\', '/'))).toContain('session-tools-core/src/runtime/agent-script.ts')
    expect(starts.filter(({ code }) => !/\b(launchWorkspaceScript|runOfficeTool|launchScript|getCommandLauncher)\b/.test(code)).map(({ file }) => file)).toEqual([])
  })
})

describe('the Claude SDK\'s Bash sandbox', () => {
  const on = normalizeSandboxSettings({ enabled: true, network: 'limited' })
  const linux = { kind: 'bwrap' as const, supportsLimitedNetwork: true, claudeSdk: { supported: true } }
  const cloudSandbox = {
    getEgressProxyPort: async () => 41000,
    pathPolicy: (cwd: string) => ({
      writable: [cwd, '/data/workspaces/w1/repo/.git'],
      hidden: ['/run/nexgile', '/data/config', '/data/home/.claude'],
      readable: ['/run/nexgile/git-credentials.sock', '/data/config/thread-hooks'],
    }),
  }

  it('in the cloud: lets the socket and the commit hooks through, allows unix sockets, and denies the credentials', async () => {
    process.env[SANDBOX_REQUIRED_ENV] = '1'
    const plan = await planClaudeSdkSandbox(cloudSandbox, ['/data/config/worktrees/t1'], on, linux, { deniedEnv: ['ANTHROPIC_API_KEY', 'NEXGILE_RUNNER_MODE', 'ANTHROPIC_API_KEY', ''] })
    expect(plan.disableBash).toBe(false)
    expect(plan.sandbox).toMatchObject({
      enabled: true,
      failIfUnavailable: true,
      allowUnsandboxedCommands: false,
      network: { httpProxyPort: 41000, allowLocalBinding: true, allowAllUnixSockets: true },
      filesystem: {
        allowWrite: ['/data/config/worktrees/t1', '/data/workspaces/w1/repo/.git'],
        denyRead: ['/run/nexgile', '/data/config', '/data/home/.claude'],
        allowRead: ['/run/nexgile/git-credentials.sock', '/data/config/thread-hooks'],
      },
      credentials: { envVars: [{ name: 'ANTHROPIC_API_KEY', mode: 'deny' }, { name: 'NEXGILE_RUNNER_MODE', mode: 'deny' }] },
    })
  })

  it('in the cloud: names the folder that the commands have as /tmp, which goes with the sandbox of the chat', async () => {
    process.env[SANDBOX_REQUIRED_ENV] = '1'
    const sandbox = new SessionSandbox({ sessionId: 'plans-a-temp', platform: 'linux' })
    const temp = (await planClaudeSdkSandbox(sandbox, ['/data/workspaces/w1'], on, linux)).env![SANDBOX_TEMP_ENV]!
    expect(temp).toStartWith(`${workFolder('plans-a-temp')}/`)
    expect(statSync(temp).isDirectory()).toBe(true)
    await sandbox.dispose()
    expect(existsSync(temp)).toBe(false)
    expect(sandbox.commandsTemp()).toBeNull()
    delete process.env[SANDBOX_REQUIRED_ENV]
    expect(new SessionSandbox({ sessionId: 'plans-a-temp' }).commandsTemp()).toBeNull()
  })

  it('on the desktop the plan is as before: no allowRead, no unix sockets, no credentials entry', async () => {
    const desktop = { getEgressProxyPort: async () => 41000, pathPolicy: (cwd: string) => ({ writable: [cwd], hidden: ['/home/me/.ssh'], readable: [] }) }
    const plan = await planClaudeSdkSandbox(desktop, ['/work'], on, linux)
    expect(plan).toEqual({
      disableBash: false,
      sandbox: {
        enabled: true,
        failIfUnavailable: true,
        autoAllowBashIfSandboxed: false,
        allowUnsandboxedCommands: false,
        network: { httpProxyPort: 41000, allowLocalBinding: true },
        filesystem: { allowWrite: ['/work'], denyRead: ['/home/me/.ssh'] },
      },
    })
  })
})

describe('the Claude CLI\'s environment', () => {
  it('in the cloud: nothing of the runner\'s, the connection\'s credentials kept for the CLI', () => {
    process.env.NEXGILE_RUNNER_MODE_RUN16 = 'dev'
    try {
      setCommandEnvRule(RULE)
      const env = buildClaudeSubprocessEnv()
      expect(Object.keys(env).filter(name => name.startsWith('NEXGILE_RUNNER_'))).toEqual([])
      expect(env.GITHUB_TOKEN).toBeUndefined()
      expect(env.ANTHROPIC_API_KEY).toBe('provider-key-value')
      setCommandEnvRule(null)
      expect(buildClaudeSubprocessEnv().NEXGILE_RUNNER_MODE_RUN16).toBe('dev')
    } finally {
      delete process.env.NEXGILE_RUNNER_MODE_RUN16
    }
  })

  it("names the file the commands of its Bash tool start with, as other commands' bash reads it", () => {
    const before = process.env[SANDBOX_BASH_ENV_ENV]
    try {
      delete process.env[SANDBOX_BASH_ENV_ENV]
      expect(buildClaudeSubprocessEnv().CLAUDE_ENV_FILE).toBe(process.env.CLAUDE_ENV_FILE as string)
      process.env[SANDBOX_BASH_ENV_ENV] = '/opt/nexgile/etc/commands.sh'
      const env = buildClaudeSubprocessEnv()
      expect(env.CLAUDE_ENV_FILE).toBe(process.env.CLAUDE_ENV_FILE ?? '/opt/nexgile/etc/commands.sh')
      expect(env.BASH_ENV).toBe(process.env.BASH_ENV as string)
    } finally {
      if (before === undefined) delete process.env[SANDBOX_BASH_ENV_ENV]
      else process.env[SANDBOX_BASH_ENV_ENV] = before
    }
  })
})

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8', env: { PATH: process.env.PATH, HOME: cwd, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' } }).trim()
}

describe.if(posix)('the session sandbox\'s paths for a commit', () => {
  it('in the cloud a thread worktree gets the repository\'s git folders, the commit hooks and the agent\'s guides; the desktop gets none', () => {
    const root = realpathSync(scratch)
    const repo = join(root, 'data', 'workspaces', 'w1', 'repo')
    const config = join(root, 'data', 'config')
    mkdirSync(repo, { recursive: true })
    mkdirSync(join(config, 'thread-hooks'), { recursive: true })
    mkdirSync(join(config, 'docs'), { recursive: true })
    git(repo, 'init', '-q', '-b', 'main')
    git(repo, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-q', '--allow-empty', '-m', 'one')
    const worktree = join(config, 'worktrees', 't1')
    git(repo, 'worktree', 'add', '-q', '-b', 'nexgile/t1', worktree)
    const sandbox = new SessionSandbox({ sessionId: 'paths', homeDir: join(root, 'data', 'home'), configDir: config, loadSettings: () => normalizeSandboxSettings({ enabled: true }) })

    const desktop = sandbox.pathPolicy(worktree)
    expect(desktop.writable).not.toContain(join(repo, '.git'))
    expect(desktop.readable).toEqual([])

    process.env[SANDBOX_REQUIRED_ENV] = '1'
    const cloud = sandbox.pathPolicy(worktree)
    expect(cloud.writable).toEqual(expect.arrayContaining([worktree, join(repo, '.git', 'worktrees', 't1'), join(repo, '.git')]))
    expect(cloud.readable).toEqual([join(config, 'thread-hooks'), join(config, 'docs')])
    for (const path of [...cloud.writable, ...cloud.readable]) expect(cloud.hidden).not.toContain(path)

    // A workstream in a subfolder of the repository: its thread reads the rest of its worktree, and no other one's
    const orders = join(worktree, 'services', 'orders')
    mkdirSync(orders, { recursive: true })
    const below = sandbox.pathPolicy(orders)
    expect(below.readable).toContain(worktree)
    expect(below.writable).toContain(orders)
    expect(below.writable).not.toContain(worktree)
    expect(sandbox.pathPolicy(join(config, 'worktrees')).readable).toEqual(cloud.readable)
    void sandbox.dispose()
  })
})

function sh(command: string, cwd: string, env: Record<string, string>): Promise<{ code: number | null; out: string }> {
  return new Promise((resolve) => {
    const child = spawn('bash', ['-c', command], { cwd, env: { ...process.env, ...env } })
    let out = ''
    child.stdout.on('data', d => { out += d })
    child.stderr.on('data', d => { out += d })
    child.on('exit', code => resolve({ code, out }))
  })
}

const backend = process.platform === 'linux' ? await detectSandboxBackend('linux') : { kind: null }
const bwrap = backend.kind === 'bwrap' ? describe : describe.skip

bwrap('a commit in a thread worktree, under bubblewrap', () => {
  let root: string
  let repo: string
  let config: string
  let worktree: string

  beforeAll(() => {
    // Not under /tmp: the sandbox replaces /tmp with its own private folder
    root = mkdtempSync('/var/tmp/nx-run16-commit-')
    repo = join(root, 'data', 'workspaces', 'w1', 'repo')
    config = join(root, 'data', 'config')
    mkdirSync(repo, { recursive: true })
    const hooks = join(config, 'thread-hooks')
    mkdirSync(hooks, { recursive: true })
    // The thread commit hook adds the trailer (THR-05)
    writeFileSync(join(hooks, 'commit-msg'), '#!/bin/sh\nprintf "\\nNexgile-Thread: t1\\n" >> "$1"\n')
    chmodSync(join(hooks, 'commit-msg'), 0o755)
    git(repo, 'init', '-q', '-b', 'main')
    git(repo, 'config', 'user.name', 'Thread')
    git(repo, 'config', 'user.email', 'thread@example.invalid')
    git(repo, 'commit', '-q', '--allow-empty', '-m', 'one')
    worktree = join(config, 'worktrees', 't1')
    git(repo, 'worktree', 'add', '-q', '-b', 'nexgile/t1', worktree)
    git(worktree, 'config', 'extensions.worktreeConfig', 'true')
    git(worktree, 'config', '--worktree', 'core.hooksPath', hooks)
  })

  afterAll(() => {
    rmSync(root, { recursive: true, force: true })
  })

  function newSandbox(id: string) {
    return new SessionSandbox({ sessionId: id, homeDir: join(root, 'data', 'home'), configDir: config, loadSettings: () => normalizeSandboxSettings({ enabled: true, network: 'blocked' }) })
  }

  async function commit(sandbox: SessionSandbox, file: string) {
    const wrapped = await sandbox.wrapShellCommand(`echo change > ${file} && git add ${file} && git commit -q -m "add ${file}" && echo committed`, worktree)
    expect(wrapped.sandboxed).toBe(true)
    // Without the computer's own Git settings (this one's may sign commits)
    return sh(wrapped.command, worktree, { ...wrapped.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' })
  }

  it('in the cloud the commit lands, with the thread trailer from the hidden config folder', async () => {
    process.env[SANDBOX_REQUIRED_ENV] = '1'
    const sandbox = newSandbox('commit-cloud')
    const { code, out } = await commit(sandbox, 'cloud.txt')
    await sandbox.dispose()
    expect(out).toContain('committed')
    expect(code).toBe(0)
    expect(git(worktree, 'log', '-1', '--format=%B')).toBe('add cloud.txt\n\nNexgile-Thread: t1')
    expect(git(repo, 'log', '-1', '--format=%s', 'nexgile/t1')).toBe('add cloud.txt')
  }, 30_000)

  it('in the cloud a thread in a subfolder of its worktree commits too, reads the folders beside it and cannot write them', async () => {
    process.env[SANDBOX_REQUIRED_ENV] = '1'
    mkdirSync(join(worktree, 'services', 'orders'), { recursive: true })
    writeFileSync(join(worktree, 'services', 'shared.txt'), 'shared\n')
    git(repo, 'worktree', 'add', '-q', '-b', 'nexgile/t2', join(config, 'worktrees', 't2'))
    const cwd = join(worktree, 'services', 'orders')
    const sandbox = newSandbox('commit-subfolder')
    const wrapped = await sandbox.wrapShellCommand(`cat ../shared.txt && echo change > sub.txt && git add sub.txt && git commit -q -m "add sub.txt" && echo committed; echo no > ../shared.txt; ls ${join(config, 'worktrees')} | sed 's/^/worktree /'`, cwd)
    const { out } = await sh(wrapped.command, cwd, { ...wrapped.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' })
    await sandbox.dispose()
    expect(out).toContain('shared\n')
    expect(out).toContain('committed')
    expect(out).toContain('Read-only file system')
    expect(out).toContain('worktree t1')
    expect(out).not.toContain('worktree t2')
    expect(git(worktree, 'log', '-1', '--format=%s')).toBe('add sub.txt')
  }, 30_000)

  it('without the forced mode the repository\'s git folder stays read-only, so the same commit fails', async () => {
    const sandbox = newSandbox('commit-desktop')
    const before = git(repo, 'rev-parse', 'nexgile/t1')
    const { code, out } = await commit(sandbox, 'desktop.txt')
    await sandbox.dispose()
    expect(out).toContain('Read-only file system')
    expect(out).not.toContain('committed')
    expect(code).not.toBe(0)
    expect(git(repo, 'rev-parse', 'nexgile/t1')).toBe(before)
  }, 30_000)
})
