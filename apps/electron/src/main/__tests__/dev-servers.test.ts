import { describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { TerminalManager, type PtyProcess, type PtySpawnOptions } from '../terminal/terminal-manager'
import type { WrappedSpawn } from '@nexgile/shared/sandbox'
import type { TerminalProfile } from '@nexgile/shared/terminal/profiles'
import { commandShell, createDevServerHost, profileCommand, shellLabel } from '../terminal/dev-servers'

class FakePty implements PtyProcess {
  static nextPid = 5000
  readonly pid = FakePty.nextPid++
  private dataListeners: Array<(data: string) => void> = []
  private exitListeners: Array<(e: { exitCode: number }) => void> = []
  constructor(readonly file: string, readonly args: string[], readonly options: PtySpawnOptions) {}
  onData(listener: (data: string) => void) {
    this.dataListeners.push(listener)
    return { dispose: () => { this.dataListeners = this.dataListeners.filter(l => l !== listener) } }
  }
  onExit(listener: (e: { exitCode: number }) => void) {
    this.exitListeners.push(listener)
    return { dispose: () => { this.exitListeners = this.exitListeners.filter(l => l !== listener) } }
  }
  write() {}
  resize() {}
  kill() { queueMicrotask(() => { for (const l of this.exitListeners) l({ exitCode: 143 }) }) }
  emit(data: string) { for (const l of this.dataListeners) l(data) }
}

function setup(options: { sandboxed?: boolean; sandboxError?: Error; profile?: TerminalProfile } = {}) {
  const base = mkdtempSync(join(tmpdir(), 'dev-servers-'))
  const work = join(base, 'app')
  mkdirSync(join(work, 'web'), { recursive: true })
  // The user's $SHELL, as a file on this disk: resolveShell only takes a $SHELL that exists
  // (/bin/bash does not on a Windows host running these Linux cases)
  const userShell = join(base, 'bin', 'bash')
  mkdirSync(join(base, 'bin'))
  writeFileSync(userShell, '')
  const spawned: FakePty[] = []
  const manager = new TerminalManager({
    spawn: (file, args, opts) => {
      const pty = new FakePty(file, args, opts)
      spawned.push(pty)
      // A dev server prints its banner right away
      setTimeout(() => pty.emit(`started ${args.at(-1)}\r\n`), 5)
      return pty
    },
    resolveCwd: () => work,
    flushIntervalMs: 1,
  })
  const wrapped: Array<{ file: string; args: string[]; cwd: string }> = []
  const disposed: string[] = []
  const host = createDevServerHost({
    manager: () => manager,
    resolveCwd: () => work,
    platform: 'linux',
    profile: () => options.profile ?? null,
    env: { PATH: '/usr/bin', SHELL: userShell, ELECTRON_RUN_AS_NODE: '1' },
    settle: { maxMs: 500, quietMs: 30 },
    createSandbox: (sessionId) => ({
      async wrapSpawn(file: string, args: string[], cwd: string): Promise<WrappedSpawn> {
        if (options.sandboxError) throw options.sandboxError
        wrapped.push({ file, args, cwd })
        return options.sandboxed
          ? { file: 'bwrap', args: ['--die-with-parent', '--', file, ...args], env: { NEXGILE_SANDBOX: 'bwrap' }, sandboxed: true }
          : { file, args, env: {}, sandboxed: false }
      },
      async dispose() { disposed.push(sessionId) },
    }),
  })
  return { base, work, userShell, manager, host, spawned, wrapped, disposed, cleanup: () => { manager.closeAll(); rmSync(base, { recursive: true, force: true }) } }
}

describe('commandShell', () => {
  it('runs a command line in the platform shell', () => {
    expect(commandShell('npm run dev', 'linux', { SHELL: '/usr/bin/zsh' }, () => true)).toEqual({ file: '/usr/bin/zsh', args: ['-c', 'npm run dev'] })
    expect(commandShell('npm run dev', 'darwin', { SHELL: '/bin/zsh' }, () => true)).toEqual({ file: '/bin/zsh', args: ['-l', '-c', 'npm run dev'] })
    const ps = commandShell('npm run dev', 'win32', { SystemRoot: 'C:\\Windows' }, () => true)
    expect(ps.file.toLowerCase()).toContain('powershell.exe')
    expect(ps.args).toEqual(['-NoLogo', '-NoProfile', '-Command', 'npm run dev'])
    expect(commandShell('npm run dev', 'win32', { ComSpec: 'C:\\Windows\\system32\\cmd.exe' }, () => false)).toEqual({ file: 'C:\\Windows\\system32\\cmd.exe', args: ['/d', '/s', '/c', 'npm run dev'] })
  })
})

const zsh: TerminalProfile = { id: 'zsh', label: 'zsh', path: '/usr/bin/zsh', family: 'posix', terminalArgs: [] }
const cmd: TerminalProfile = { id: 'cmd', label: 'Command Prompt', path: 'C:\\Windows\\System32\\cmd.exe', family: 'cmd', terminalArgs: [] }
const wsl: TerminalProfile = { id: 'wsl', label: 'WSL', path: 'C:\\Windows\\System32\\wsl.exe', family: 'wsl', terminalArgs: [] }

describe('profileCommand', () => {
  it('runs the command through the default terminal profile (#32)', () => {
    expect(profileCommand('npm run dev', zsh, 'linux', {})).toEqual({ file: '/usr/bin/zsh', args: ['-c', 'npm run dev'], env: {} })
    expect(profileCommand('npm run dev', cmd, 'win32', {})).toEqual({ file: cmd.path, args: ['/d', '/c', '%NEXGILE_SHELL_COMMAND%'], env: { NEXGILE_SHELL_COMMAND: 'npm run dev' } })
    expect(profileCommand('npm run dev', wsl, 'win32', { WSLENV: 'FOO/u' }).env).toEqual({ NEXGILE_SHELL_COMMAND: 'npm run dev', WSLENV: 'FOO/u:NEXGILE_SHELL_COMMAND' })
    // Automatic, or the NEXGILE_TERMINAL_SHELL override: the user's shell
    expect(profileCommand('npm run dev', null, 'linux', { SHELL: '/bin/bash' }, () => true)).toEqual({ file: '/bin/bash', args: ['-c', 'npm run dev'], env: {} })
    expect(profileCommand('x', zsh, 'linux', { NEXGILE_TERMINAL_SHELL: '/usr/bin/fish' }).file).toBe('/usr/bin/fish')
  })
})

describe('createDevServerHost', () => {
  it('uses the default terminal profile, and its shell inside the sandbox when it is POSIX', async () => {
    const plain = setup({ profile: zsh })
    try {
      await plain.host.start('s1', { command: 'npm run dev' })
      expect(plain.spawned[0]!.file).toBe('/usr/bin/zsh')
      expect(plain.spawned[0]!.args).toEqual(['-c', 'npm run dev'])
    } finally {
      plain.cleanup()
    }
    const boxed = setup({ profile: zsh, sandboxed: true })
    try {
      await boxed.host.start('s1', { command: 'npm run dev' })
      expect(boxed.wrapped[0]!.file).toBe('/usr/bin/zsh')
    } finally {
      boxed.cleanup()
    }
  })

  it('starts a command in a named terminal and returns its first output', async () => {
    const { host, spawned, work, userShell, cleanup } = setup()
    try {
      const result = await host.start('s1', { command: 'npm run dev' })
      expect(result.reused).toBe(false)
      expect(result.server).toMatchObject({ sessionId: 's1', name: 'Nexgile: npm run dev', command: 'npm run dev', cwd: work, running: true, sandboxed: false })
      expect(result.output?.text).toBe('started npm run dev')
      // The agent is told which shell runs it (not the Bash tool's)
      expect(result.shell).toBe(shellLabel(spawned[0]!.file))
      expect(spawned[0]!.file).toBe(userShell)
      expect(spawned[0]!.args).toEqual(['-c', 'npm run dev'])
      expect(spawned[0]!.options.env.ELECTRON_RUN_AS_NODE).toBeUndefined()
      expect(spawned[0]!.options.env.NEXGILE_SESSION_ID).toBe('s1')
    } finally {
      cleanup()
    }
  })

  // An agent on Windows wrote `PORT=3100 node src/server.js` and PowerShell refused it
  it('names the shell a command runs in', () => {
    expect(shellLabel('C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe')).toBe('Windows PowerShell')
    expect(shellLabel('C:\\Program Files\\PowerShell\\7\\pwsh.exe')).toBe('PowerShell')
    expect(shellLabel('C:\\Windows\\system32\\cmd.exe')).toBe('Command Prompt (cmd.exe)')
    expect(shellLabel('/bin/zsh')).toBe('zsh')
  })

  it('reuses the terminal of a command that is already running in the same folder', async () => {
    const { host, spawned, cleanup } = setup()
    try {
      const first = await host.start('s1', { command: 'npm run dev' })
      const second = await host.start('s1', { command: 'npm  run dev' })
      expect(second.reused).toBe(true)
      expect(second.server.id).toBe(first.server.id)
      expect(spawned).toHaveLength(1)
      // Another folder, or another session, starts its own
      const web = await host.start('s1', { command: 'npm run dev', cwd: 'web' })
      expect(web.reused).toBe(false)
      expect(web.server.cwd.endsWith('web')).toBe(true)
      await host.start('s2', { command: 'npm run dev' })
      expect(spawned).toHaveLength(3)
      expect((await host.list('s1')).map(s => s.cwd.endsWith('web'))).toEqual([false, true])
    } finally {
      cleanup()
    }
  })

  it('runs the command in the session sandbox when it is on', async () => {
    const { host, spawned, wrapped, work, cleanup } = setup({ sandboxed: true })
    try {
      const result = await host.start('s1', { command: 'npm start' })
      expect(wrapped).toEqual([{ file: 'bash', args: ['-c', 'npm start'], cwd: work }])
      expect(spawned[0]!.file).toBe('bwrap')
      expect(spawned[0]!.args).toEqual(['--die-with-parent', '--', 'bash', '-c', 'npm start'])
      expect(spawned[0]!.options.env).toMatchObject({ NEXGILE_SANDBOX: 'bwrap', PATH: '/usr/bin' })
      expect(result.server.sandboxed).toBe(true)
      // The sandbox's own shell is not named after its wrapper
      expect(result.shell).toBeUndefined()
    } finally {
      cleanup()
    }
  })

  it('refuses when the sandbox is required but missing, and rejects a missing folder', async () => {
    const { host, spawned, cleanup } = setup({ sandboxError: new Error('the sandbox is required') })
    try {
      await expect(host.start('s1', { command: 'npm start' })).rejects.toThrow('the sandbox is required')
      await expect(host.start('s1', { command: 'npm start', cwd: 'nope' })).rejects.toThrow('does not exist')
      await expect(host.start('s1', { command: '  ' })).rejects.toThrow('A command is required')
      expect(spawned).toHaveLength(0)
    } finally {
      cleanup()
    }
  })

  it('lists dev servers (not the shell), reads their output and stops them', async () => {
    const { host, manager, cleanup } = setup()
    try {
      await manager.open('s1')
      const { server } = await host.start('s1', { command: 'serve' })
      const list = await host.list('s1')
      expect(list.map(s => s.id)).toEqual([server.id])
      const output = await host.output('s1', server.id, { maxLines: 10 })
      expect(output?.text).toBe('started serve')
      // Another session's ids are not reachable
      expect(await host.output('s2', server.id)).toBeNull()
      expect(await host.stop('s2', server.id)).toBeNull()
      expect(await host.output('s1', 's1')).toBeNull()
      const stopped = await host.stop('s1', server.id)
      expect(stopped).toMatchObject({ id: server.id, running: false, exitCode: 143 })
      expect((await host.list('s1'))[0]!.running).toBe(false)
    } finally {
      cleanup()
    }
  })

  it('disposes a deleted session\'s sandbox', async () => {
    const { host, disposed, cleanup } = setup()
    try {
      await host.start('s1', { command: 'a' })
      host.closeSession('s1')
      host.closeSession('s2')
      expect(disposed).toEqual(['s1'])
    } finally {
      cleanup()
    }
  })
})

describe('project environment (PRJ-07)', () => {
  it('gives a dev server the variables it is started with, over the inherited ones', async () => {
    const t = setup()
    try {
      await t.host.start('s1', { command: 'npm run dev', env: { API_TOKEN: 'abc', PATH_EXTRA: '1' } })
      const env = t.spawned[0]!.options.env as Record<string, string>
      expect(env.API_TOKEN).toBe('abc')
      expect(env.PATH).toBe('/usr/bin')
      expect(env.NEXGILE_SESSION_ID).toBe('s1')
    } finally {
      t.cleanup()
    }
  })
})
