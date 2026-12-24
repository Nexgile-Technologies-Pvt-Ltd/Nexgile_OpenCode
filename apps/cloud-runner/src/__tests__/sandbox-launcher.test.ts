/**
 * RUN-16 steps 2 and 3: the runner's command launcher. Every hook, thread setup command and terminal shell runs as
 * `limit-run ... bwrap ... -- <command>`, sees `NEXGILE_SANDBOX=bwrap`, gets no `NEXGILE_RUNNER_*` variable, GitHub
 * token or AI connection credential, gets the workspace's secrets (not for `lsp`), sees none of the runner's files
 * but the Git credential socket, and fails (counted, never run outside) when no sandbox can start.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'bun:test'
import { spawn } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import net from 'node:net'
import { join } from 'node:path'
import { SandboxUnavailableError, detectSandboxBackend } from '@nexgile/shared/sandbox'
import type { LaunchRequest } from '@nexgile/shared/sandbox/command-launcher'
import { commandEnv, createSandboxLauncher, runnerHiddenPaths, sandboxEnv, type LaunchOutcome } from '../sandbox-launcher.ts'
import { COMMANDS_BASH_ENV, makeToolFolders, toolFolders } from '../tool-folders.ts'

const dropped = new Set(['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'CLAUDE_CODE_OAUTH_TOKEN', 'GH_TOKEN', 'GITHUB_TOKEN'])
const rules = { dropped, workspaceSecrets: () => ({ NPM_TOKEN: 'npm-secret', STRIPE_KEY: 'sk_test_x', ANTHROPIC_API_KEY: 'never-from-secrets', NEXGILE_RUNNER_X: 'never' }) }

describe('commandEnv', () => {
  const env = { PATH: '/usr/bin', HOME: '/data/home', NEXGILE_RUNNER_MODE: 'platform', NEXGILE_RUNNER_DEV_TOKEN_FILE: '/run/nexgile-dev/token', NEXGILE_RUNNERX: 'kept', ANTHROPIC_API_KEY: 'sk-ant-from-postInit', GITHUB_TOKEN: 'ghs_x', NEXGILE_GIT_CREDENTIAL_SOCKET: '/run/nexgile/git-credentials.sock' }

  it('drops every NEXGILE_RUNNER_* variable, GitHub tokens and AI credentials, and adds the workspace secrets', () => {
    for (const purpose of ['hook', 'setup', 'terminal', 'mcp', 'other'] as const) {
      expect(commandEnv(env, purpose, rules)).toEqual({ PATH: '/usr/bin', HOME: '/data/home', NEXGILE_RUNNERX: 'kept', NEXGILE_GIT_CREDENTIAL_SOCKET: '/run/nexgile/git-credentials.sock', NPM_TOKEN: 'npm-secret', STRIPE_KEY: 'sk_test_x' })
    }
  })

  it('a language server never gets the workspace secrets (RUN-04 step 3)', () => {
    expect(commandEnv(env, 'lsp', rules)).toEqual({ PATH: '/usr/bin', HOME: '/data/home', NEXGILE_RUNNERX: 'kept', NEXGILE_GIT_CREDENTIAL_SOCKET: '/run/nexgile/git-credentials.sock' })
  })

  it('names the runner\'s files and puts them in the environment for every session sandbox', () => {
    const paths = { dataDir: '/data', configDir: '/data/config', homeDir: '/data/home', workspaceRoot: '/data/workspace', gitCredentialSocket: '/run/nexgile/git-credentials.sock', tokenFiles: ['/srv/dev-token'] }
    expect(runnerHiddenPaths(paths)).toEqual(['/run/nexgile', '/run/nexgile-bootstrap', '/run/nexgile-dev', '/opt/nexgile/git-sandbox', '/data/.nexgile-volume.json', '/data/.lease', '/data/home/.claude', '/data/home/.nexgile', '/srv/dev-token'])
    expect(sandboxEnv(paths)).toEqual({
      NEXGILE_SANDBOX_EXTRA_HIDDEN: '/run/nexgile:/run/nexgile-bootstrap:/run/nexgile-dev:/opt/nexgile/git-sandbox:/data/.nexgile-volume.json:/data/.lease:/data/home/.claude:/data/home/.nexgile:/srv/dev-token',
      NEXGILE_SANDBOX_EXTRA_BINDS: '/run/nexgile/git-credentials.sock',
    })
  })

  it('lets commands write the tool folders of the home folder, not the home folder, and names the file their bash reads first', () => {
    const paths = { dataDir: '/data', configDir: '/data/config', homeDir: '/data/home', workspaceRoot: '/data/workspace', gitCredentialSocket: '/run/nexgile/git-credentials.sock', toolFolders: toolFolders('/data/home'), bashEnvFile: COMMANDS_BASH_ENV }
    const env = sandboxEnv(paths)
    const binds = env.NEXGILE_SANDBOX_EXTRA_BINDS!.split(':')
    expect(binds).toContain('/run/nexgile/git-credentials.sock')
    for (const folder of ['.npm', '.gradle', '.m2', '.cargo', 'go', '.local/bin']) expect(binds).toContain(`/data/home/${folder}`)
    // What a program of the runner reads outside a sandbox stays out of a command's reach
    for (const kept of ['', '/.config', '/.local', '/.local/lib', '/.claude', '/.nexgile', '/.ssh', '/.pi', '/.terminal']) expect(binds).not.toContain(`/data/home${kept}`)
    expect(env.NEXGILE_SANDBOX_BASH_ENV).toBe('/opt/nexgile/etc/commands.sh')
  })

  it('leaves out token files inside a hidden folder, so the folder looks empty in the sandbox (break-out check 17)', () => {
    const paths = { dataDir: '/data', configDir: '/data/config', homeDir: '/data/home', workspaceRoot: '/data/workspace', tokenFiles: ['/run/nexgile-bootstrap/runner-credential', '/run/nexgile-bootstrap/dev-token', '/run/nexgile-dev/token', '/run/nexgile-bootstrapped', '/srv/dev-token'] }
    const hidden = runnerHiddenPaths(paths)
    expect(hidden.filter(path => path.startsWith('/run/nexgile-bootstrap/') || path.startsWith('/run/nexgile-dev/'))).toEqual([])
    expect(hidden).toContain('/run/nexgile-bootstrap')
    expect(hidden).toContain('/run/nexgile-bootstrapped')
    expect(hidden).toContain('/srv/dev-token')
  })
})

describe('makeToolFolders', () => {
  it('makes what is missing, keeps what is there, and goes on after one that cannot be made', () => {
    const home = mkdtempSync('/tmp/nx-tool-folders-')
    try {
      writeFileSync(join(home, '.gradle'), 'a file in its place')
      mkdirSync(join(home, '.m2'))
      writeFileSync(join(home, '.m2', 'kept'), 'x')
      const failed: string[] = []
      makeToolFolders(home, folder => failed.push(folder))
      makeToolFolders(home, () => {})
      expect(failed).toEqual([join(home, '.gradle')])
      expect(existsSync(join(home, '.m2', 'kept'))).toBe(true)
      expect(toolFolders(home).every(folder => existsSync(folder))).toBe(true)
    } finally {
      rmSync(home, { recursive: true, force: true })
    }
  })
})

describe('createSandboxLauncher with a stand-in sandbox', () => {
  const paths = { dataDir: '/data', configDir: '/data/config', homeDir: '/data/home', workspaceRoot: '/data/workspace' }
  const req = (over: Partial<LaunchRequest> = {}): LaunchRequest => ({ command: 'npm ci', shell: true, cwd: '/', env: { PATH: '/usr/bin', NEXGILE_RUNNER_MODE: 'platform' }, purpose: 'setup', ...over })

  it('puts limit-run in front of bwrap, and the sandbox\'s variables over the command\'s', async () => {
    const seen: Array<{ file: string; args: string[]; cwd: string }> = []
    const outcomes: LaunchOutcome[] = []
    const launcher = createSandboxLauncher({
      paths, env: rules, limitRun: () => ['/opt/nexgile/bin/limit-run', '--nproc=1792'],
      createSandbox: () => ({
        wrapSpawn: async (file, args, cwd) => { seen.push({ file, args, cwd }); return { file: 'bwrap', args: ['--unshare-pid', '--', file, ...args], env: { NEXGILE_SANDBOX: 'bwrap', TMPDIR: '/tmp' }, sandboxed: true } },
        dispose: async () => {},
      }),
      onLaunch: o => outcomes.push(o),
    })
    const plan = await launcher.launch(req())
    expect(seen).toEqual([{ file: '/bin/sh', args: ['-c', 'npm ci'], cwd: '/' }])
    expect(plan.file).toBe('/opt/nexgile/bin/limit-run')
    expect(plan.args).toEqual(['--nproc=1792', 'bwrap', '--unshare-pid', '--', '/bin/sh', '-c', 'npm ci'])
    expect(plan.env).toEqual({ PATH: '/usr/bin', NPM_TOKEN: 'npm-secret', STRIPE_KEY: 'sk_test_x', NEXGILE_SANDBOX: 'bwrap', TMPDIR: '/tmp' })
    expect(outcomes).toEqual([{ purpose: 'setup', result: 'sandboxed' }])
    // Without limit-run (a host runner without one) bwrap comes first
    const bare = createSandboxLauncher({ paths, env: rules, limitRun: () => [], createSandbox: () => ({ wrapSpawn: async (f, a) => ({ file: 'bwrap', args: ['--', f, ...a], env: {}, sandboxed: true }), dispose: async () => {} }) })
    expect((await bare.launch(req({ shell: false, command: '/usr/bin/env', args: ['x'] }))).file).toBe('bwrap')
  })

  it('refuses (and counts) when no sandbox can start or the sandbox comes back off; it never runs the command outside', async () => {
    const outcomes: LaunchOutcome[] = []
    const unavailable = createSandboxLauncher({
      paths, env: rules, limitRun: () => [],
      createSandbox: () => ({ wrapSpawn: async () => { throw new SandboxUnavailableError('bwrap: setting up uid map: Permission denied') }, dispose: async () => {} }),
      onLaunch: o => outcomes.push(o),
    })
    await expect(unavailable.launch(req({ purpose: 'hook' }))).rejects.toBeInstanceOf(SandboxUnavailableError)
    const off = createSandboxLauncher({
      paths, env: rules, limitRun: () => [],
      createSandbox: () => ({ wrapSpawn: async (file, args) => ({ file, args, env: {}, sandboxed: false }), dispose: async () => {} }),
      onLaunch: o => outcomes.push(o),
    })
    await expect(off.launch(req({ purpose: 'terminal' }))).rejects.toThrow('could not turn the sandbox on')
    const broken = createSandboxLauncher({ paths, env: rules, limitRun: () => [], createSandbox: () => ({ wrapSpawn: async () => { throw new Error('mkdtemp failed') }, dispose: async () => {} }), onLaunch: o => outcomes.push(o) })
    await expect(broken.launch(req())).rejects.toThrow('mkdtemp failed')
    expect(outcomes.map(o => [o.purpose, o.result])).toEqual([['hook', 'unavailable'], ['terminal', 'unavailable'], ['setup', 'error']])
  })

  it('RUN-17: passes a dev server\'s inbound request to the sandbox and returns the socket it made; other commands ask for none', async () => {
    const extras: Array<unknown> = []
    const launcher = createSandboxLauncher({
      paths, env: rules, limitRun: () => [],
      createSandbox: () => ({
        wrapSpawn: async (f, a, _cwd, extra) => {
          extras.push(extra)
          return { file: 'bwrap', args: ['--', f, ...a], env: {}, sandboxed: true, ...(extra?.inbound ? { inboundSocket: `/run/sbx/inbound/${extra.inbound.id}/in.sock` } : {}) }
        },
        dispose: async () => {},
      }),
    })
    const devServer = await launcher.launch(req({ purpose: 'terminal', sessionId: 's1', shell: false, command: 'bash', args: ['-c', 'bun run dev'], inbound: { id: 'a1b2c3d4e5f6' } }))
    expect(devServer.inboundSocket).toBe('/run/sbx/inbound/a1b2c3d4e5f6/in.sock')
    const hook = await launcher.launch(req({ purpose: 'hook' }))
    expect(hook.inboundSocket).toBeUndefined()
    expect(extras).toEqual([{ writable: [], inbound: { id: 'a1b2c3d4e5f6' } }, { writable: [] }])
  })

  it('keeps one sandbox per purpose and session (and per PTY), and disposes them all', async () => {
    const created: string[] = []
    let disposed = 0
    const launcher = createSandboxLauncher({
      paths, env: rules, limitRun: () => [],
      createSandbox: key => { created.push(`${key.purpose}/${key.sessionId ?? '-'}/${key.interactive}`); return { wrapSpawn: async (f, a) => ({ file: f, args: a, env: {}, sandboxed: true }), dispose: async () => { disposed++ } } },
    })
    await launcher.launch(req({ purpose: 'hook' }))
    await launcher.launch(req({ purpose: 'hook' }))
    await launcher.launch(req({ purpose: 'hook', sessionId: 's1' }))
    await launcher.launch(req({ purpose: 'terminal', sessionId: 's1', interactive: true }))
    await launcher.launch(req({ purpose: 'terminal', sessionId: 's1', interactive: true }))
    await launcher.launch(req({ purpose: 'setup' }))
    expect(created).toEqual(['hook/-/false', 'hook/s1/false', 'terminal/s1/true', 'setup/-/false'])
    await launcher.dispose()
    expect(disposed).toBe(4)
  })
})

const backend = process.platform === 'linux' ? await detectSandboxBackend('linux') : { kind: null }
const linux = backend.kind === 'bwrap' ? describe : describe.skip

linux('createSandboxLauncher for real (bubblewrap)', () => {
  let root: string
  let socket: net.Server
  const saved = process.env.NEXGILE_SANDBOX_REQUIRED
  let paths: { dataDir: string; configDir: string; homeDir: string; workspaceRoot: string; gitCredentialSocket: string; tokenFiles: string[] }

  beforeAll(async () => {
    process.env.NEXGILE_SANDBOX_REQUIRED = '1'
    root = mkdtempSync('/var/tmp/run16-launch-')
    const data = join(root, 'data')
    paths = {
      dataDir: data,
      configDir: join(data, 'config'),
      homeDir: join(data, 'home'),
      workspaceRoot: join(data, 'workspace'),
      gitCredentialSocket: join(data, 'home', '.nexgile', 'git-credentials.sock'),
      tokenFiles: [join(root, 'dev-token')],
    }
    for (const dir of [paths.configDir, join(paths.homeDir, '.nexgile'), join(paths.homeDir, '.claude'), join(paths.workspaceRoot, 'repo')]) mkdirSync(dir, { recursive: true })
    writeFileSync(join(paths.configDir, 'config.json'), '{"secret":"CONFIG-SECRET"}')
    writeFileSync(join(paths.configDir, 'credentials.enc'), 'ENCRYPTED-CREDENTIALS')
    writeFileSync(join(data, '.lease'), 'LEASE')
    writeFileSync(join(paths.homeDir, '.claude', '.credentials.json'), 'CLAUDE-CREDENTIALS')
    writeFileSync(join(root, 'dev-token'), 'DEV-TOKEN-VALUE')
    // A stand-in for RUN-09's limit-run: it records that it ran, then runs the rest
    const limitRun = join(root, 'limit-run')
    writeFileSync(limitRun, `#!/bin/sh\necho "limit-run $1" > ${join(root, 'limit-run.log')}\nshift\nexec "$@"\n`)
    chmodSync(limitRun, 0o755)
    socket = net.createServer(s => s.on('data', () => s.end('password=ghs_from_socket\n')))
    await new Promise<void>(done => socket.listen(paths.gitCredentialSocket, done))
  })

  afterAll(async () => {
    if (saved === undefined) delete process.env.NEXGILE_SANDBOX_REQUIRED
    else process.env.NEXGILE_SANDBOX_REQUIRED = saved
    await new Promise<void>(done => socket.close(() => done()))
    rmSync(root, { recursive: true, force: true })
  })

  afterEach(() => { rmSync(join(root, 'limit-run.log'), { force: true }) })

  function run(plan: { file: string; args: string[]; env: Record<string, string> }, cwd: string): Promise<string> {
    return new Promise((done) => {
      const child = spawn(plan.file, plan.args, { cwd, env: plan.env })
      let out = ''
      child.stdout.on('data', d => { out += d })
      child.stderr.on('data', d => { out += d })
      child.on('close', () => done(out))
    })
  }

  it('a hook sees bwrap, its own processes only, no runner file or variable, the workspace secrets and the socket', async () => {
    const outcomes: LaunchOutcome[] = []
    const launcher = createSandboxLauncher({ paths, env: rules, limitRun: () => [join(root, 'limit-run'), '--nproc=512'], onLaunch: o => outcomes.push(o) })
    const cwd = join(paths.workspaceRoot, 'repo')
    const env: Record<string, string> = { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: paths.homeDir, NEXGILE_RUNNER_MODE: 'platform', NEXGILE_RUNNER_CREDENTIAL_FILE: '/run/nexgile/runner-credential', ANTHROPIC_API_KEY: 'sk-ant-runner-process-env', GITHUB_TOKEN: 'ghs_leaked' }
    const script = [
      'echo "sandbox=$NEXGILE_SANDBOX network=$NEXGILE_SANDBOX_NETWORK"',
      'env | sort',
      `cat ${paths.configDir}/config.json ${paths.configDir}/credentials.enc ${paths.dataDir}/.lease ${paths.homeDir}/.claude/.credentials.json ${root}/dev-token 2>&1`,
      `ls -A ${paths.configDir} ${paths.homeDir}/.claude 2>&1`,
      `ls -A ${paths.homeDir}/.nexgile`,
      `python3 -c "import socket,sys; s=socket.socket(socket.AF_UNIX); s.connect(sys.argv[1]); s.sendall(b'get'); print('socket=' + s.recv(64).decode().strip())" ${paths.gitCredentialSocket}`,
      'echo "pids=$(ls /proc | grep -c "^[0-9]")"',
      `echo "runner-pid-visible=$(test -e /proc/${process.pid}/environ && echo yes || echo no)"`,
      'cat /proc/1/cmdline | tr "\\0" " "; echo',
      'touch made-here && echo wrote-cwd',
    ].join('; ')
    const plan = await launcher.launch({ command: script, shell: true, cwd, env, purpose: 'hook' })
    const out = await run(plan, cwd)
    expect(readFileSync(join(root, 'limit-run.log'), 'utf8')).toBe('limit-run --nproc=512\n')
    expect(out).toContain('sandbox=bwrap network=limited')
    for (const secret of ['NEXGILE_RUNNER_', 'sk-ant-runner-process-env', 'ghs_leaked', 'CONFIG-SECRET', 'ENCRYPTED-CREDENTIALS', 'LEASE', 'CLAUDE-CREDENTIALS', 'DEV-TOKEN-VALUE']) expect([secret, out.includes(secret)]).toEqual([secret, false])
    expect(out).toContain('NPM_TOKEN=npm-secret')
    expect(out).toContain('socket=password=ghs_from_socket')
    expect(out).toMatch(/\ngit-credentials\.sock\n/)
    expect(out).toContain('runner-pid-visible=no')
    // A new PID namespace: a handful of processes (bwrap's init, the shell and its commands)
    const pids = Number(/pids=(\d+)/.exec(out)?.[1])
    expect(pids).toBeGreaterThan(0)
    expect(pids).toBeLessThan(8)
    expect(out).toContain('wrote-cwd')
    expect(existsSync(join(cwd, 'made-here'))).toBe(true)
    expect(outcomes).toEqual([{ purpose: 'hook', result: 'sandboxed' }])
    await launcher.dispose()
  })

  it('without the workspace secrets for a language server', async () => {
    const launcher = createSandboxLauncher({ paths, env: rules, limitRun: () => [] })
    const cwd = join(paths.workspaceRoot, 'repo')
    const plan = await launcher.launch({ command: '/usr/bin/env', cwd, env: { PATH: process.env.PATH ?? '/usr/bin:/bin' }, purpose: 'lsp' })
    const out = await run(plan, cwd)
    expect(out).toContain('NEXGILE_SANDBOX=bwrap')
    expect(out).not.toContain('NPM_TOKEN')
    await launcher.dispose()
  })
})
