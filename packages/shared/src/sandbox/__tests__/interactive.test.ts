/**
 * Interactive shells in bubblewrap (RUN-07 step 5): a terminal's shell keeps its PTY as the
 * controlling terminal (no `--new-session`), so job control works. Every other command keeps
 * `--new-session`, which stops it from typing into the terminal it came from (TIOCSTI).
 */
import { afterEach, describe, expect, it } from 'bun:test'
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'fs'
import { tmpdir } from 'os'
import { join, relative } from 'path'
import { buildSandboxPlan, type SandboxPlanInput } from '../backends.ts'
import { SessionSandbox } from '../session-sandbox.ts'
import { normalizeSandboxSettings } from '../settings.ts'

const base: SandboxPlanInput = {
  backend: 'bwrap',
  file: '/bin/bash',
  args: ['-l'],
  cwd: '/data/workspace',
  writable: ['/data/workspace'],
  readable: [],
  hidden: [{ path: '/data/config', isDirectory: true }],
  tmpDir: '/tmp/nxsbx-s/tmp',
  network: 'open',
}

const limited: Partial<SandboxPlanInput> = {
  network: 'limited',
  egress: { kind: 'unix', socketPath: '/tmp/nxsbx-s/bridge/egress.sock', bridgeScript: '/tmp/nxsbx-s/bridge/bridge.cjs', runtime: '/usr/local/bin/bun', runtimeEnv: {} },
}

const withoutNewSession = (args: string[]) => args.filter(a => a !== '--new-session')

describe('buildSandboxPlan: interactive', () => {
  it('keeps --new-session when interactive is not set or false', () => {
    expect(buildSandboxPlan(base).args).toContain('--new-session')
    expect(buildSandboxPlan({ ...base, interactive: false }).args).toContain('--new-session')
    expect(buildSandboxPlan({ ...base, ...limited }).args).toContain('--new-session')
  })

  it('leaves out only --new-session when interactive is set', () => {
    for (const extra of [{}, { network: 'blocked' as const }, limited]) {
      const plain = buildSandboxPlan({ ...base, ...extra })
      const interactive = buildSandboxPlan({ ...base, ...extra, interactive: true })
      expect(interactive.args).not.toContain('--new-session')
      expect(interactive.args).toEqual(withoutNewSession(plain.args))
      expect(interactive.env).toEqual(plain.env)
      expect(interactive.file).toBe('bwrap')
    }
  })

  it('keeps the network namespace and the egress bridge with limited network (C13)', () => {
    const plan = buildSandboxPlan({ ...base, ...limited, interactive: true })
    expect(plan.args).toContain('--unshare-net')
    expect(plan.args).toContain('--unshare-pid')
    expect(plan.args).toContain('--die-with-parent')
    expect(plan.args.join(' ')).toContain('--bind /tmp/nxsbx-s/bridge /tmp/.nexgile-sandbox')
    expect(plan.args.slice(plan.args.lastIndexOf('--') + 1)).toEqual(['/usr/local/bin/bun', '--no-env-file', '--config=/dev/null', '/tmp/.nexgile-sandbox/bridge.cjs', '/tmp/.nexgile-sandbox/egress.sock', '3128', '/bin/bash', '-l'])
    expect(plan.env.NEXGILE_SANDBOX).toBe('bwrap')
    expect(plan.env.NEXGILE_SANDBOX_NETWORK).toBe('limited')
  })

  it('puts a person\'s own folders in place of others, after everything that is hidden (SHW-6)', () => {
    const { args } = buildSandboxPlan({ ...base, mounts: [{ source: '/data/editor/eddie/state', target: '/data/config/x' }] })
    const at = args.indexOf('/data/editor/eddie/state')
    expect(args.slice(at - 1, at + 2)).toEqual(['--bind', '/data/editor/eddie/state', '/data/config/x'])
    expect(at).toBeGreaterThan(args.indexOf('/data/config'))
  })

  it('puts a file in place of the image\'s for reading alone (CLI-4)', () => {
    const { args } = buildSandboxPlan({ ...base, mounts: [{ source: '/data/ssh/eddie/passwd', target: '/etc/passwd', isReadOnly: true }] })
    const at = args.indexOf('/data/ssh/eddie/passwd')
    expect(args.slice(at - 1, at + 2)).toEqual(['--ro-bind', '/data/ssh/eddie/passwd', '/etc/passwd'])
  })

  it('applies to bubblewrap in WSL too, and changes nothing for sandbox-exec', () => {
    const wsl: SandboxPlanInput = { ...base, backend: 'wsl', cwd: 'C:\\Work', writable: ['C:\\Work'], hidden: [], tmpDir: 'C:\\Temp\\nxsbx\\tmp' }
    expect(buildSandboxPlan(wsl).args).toContain('--new-session')
    expect(buildSandboxPlan({ ...wsl, interactive: true }).args).not.toContain('--new-session')
    const mac: SandboxPlanInput = { ...base, backend: 'sandbox-exec' }
    expect(buildSandboxPlan({ ...mac, interactive: true })).toEqual(buildSandboxPlan(mac))
  })
})

describe('SessionSandbox: interactive', () => {
  const dirs: string[] = []
  const sandboxes: SessionSandbox[] = []
  afterEach(async () => {
    for (const sandbox of sandboxes.splice(0)) await sandbox.dispose()
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
  })

  const create = (interactive?: boolean) => {
    const home = mkdtempSync(join(tmpdir(), 'nx-interactive-'))
    dirs.push(home)
    const sandbox = new SessionSandbox({
      sessionId: 's1',
      platform: 'linux',
      homeDir: home,
      configDir: join(home, '.nexgile'),
      loadSettings: () => normalizeSandboxSettings({ enabled: true, network: 'blocked' }),
      detectBackend: async () => ({ kind: 'bwrap', supportsLimitedNetwork: true }),
      ...(interactive === undefined ? {} : { interactive }),
    })
    sandboxes.push(sandbox)
    return { sandbox, home }
  }

  it('wraps a terminal shell without --new-session, and every other command with it', async () => {
    const shell = create(true)
    const wrappedShell = await shell.sandbox.wrapSpawn('/bin/bash', ['-l'], shell.home)
    expect(wrappedShell.sandboxed).toBe(true)
    expect(wrappedShell.args).not.toContain('--new-session')
    expect(wrappedShell.args).toContain('--unshare-net')
    expect(wrappedShell.args.slice(-3)).toEqual(['--', '/bin/bash', '-l'])

    for (const interactive of [undefined, false]) {
      const other = create(interactive)
      const wrapped = await other.sandbox.wrapSpawn('bash', ['-c', 'npm run dev'], other.home)
      expect(wrapped.args).toContain('--new-session')
      const shellCommand = await other.sandbox.wrapShellCommand('npm test', other.home)
      expect(shellCommand.command).toContain('--new-session')
    }
  })
})

/** The repository's source files (no tests, no dependencies or build output) */
function sourceFiles(root: string): string[] {
  const out: string[] = []
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      if (name === 'node_modules' || name === 'dist' || name === 'release' || name.startsWith('.')) continue
      const path = join(dir, name)
      const stat = statSync(path)
      if (stat.isDirectory()) {
        if (name === '__tests__') continue
        walk(path)
      } else if (/\.(ts|tsx|mts)$/.test(name) && !/\.(test|spec|isolated)\.tsx?$/.test(name)) {
        out.push(path)
      }
    }
  }
  walk(root)
  return out
}

describe('the callers of SessionSandbox', () => {
  it('only the cloud runner\'s terminal shell, a person\'s editor and their SSH ask for an interactive sandbox', () => {
    const repo = join(import.meta.dir, '..', '..', '..', '..', '..')
    const callers: string[] = []
    const interactive: string[] = []
    // RUN-16's launcher builds the sandbox of the request it is given: interactive only when its caller asked
    // (sandbox-launcher.test.ts), so the launch requests that ask are checked instead (below)
    const launcher = join('apps', 'cloud-runner', 'src', 'sandbox-launcher.ts')
    const launchRequests: string[] = []
    for (const root of ['apps', 'packages']) {
      for (const file of sourceFiles(join(repo, root))) {
        const text = readFileSync(file, 'utf-8')
        const asks = /\binteractive\s*:\s*true\b/.test(text)
        if (asks && relative(repo, file) !== launcher && /getCommandLauncher\(|\.launch\(/.test(text)) launchRequests.push(relative(repo, file))
        if (!text.includes('new SessionSandbox(')) continue
        callers.push(relative(repo, file))
        if (asks && relative(repo, file) !== launcher) interactive.push(relative(repo, file))
      }
    }
    // The agent's commands (Claude and Pi), MCP servers and dev servers all build sandboxes
    expect(callers.length).toBeGreaterThanOrEqual(4)
    expect(callers).toContain(launcher)
    expect(interactive.filter(file => !file.startsWith(join('apps', 'cloud-runner', 'src', 'terminal')))).toEqual([])
    // SHW-6, CLI-4: a person's editor and what they reach with SSH are shells of theirs too; both start away from any terminal that the runner may have
    const own = [join('web-editor', 'editors.ts'), join('tunnels', 'shells.ts')].map(file => join('apps', 'cloud-runner', 'src', file))
    for (const file of own) expect(readFileSync(join(repo, file), 'utf-8')).toMatch(/spawn\(plan\.file, plan\.args, \{[^}]*detached: true/)
    expect(launchRequests.filter(file => !own.includes(file) && !file.startsWith(join('apps', 'cloud-runner', 'src', 'terminal')))).toEqual([])
  }, 60_000) // it reads every source file of the repository, which takes a while when none of them was read before
})
