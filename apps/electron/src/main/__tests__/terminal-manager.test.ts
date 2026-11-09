import { describe, expect, it } from 'bun:test'
import { TerminalManager, type PtyProcess, type PtySpawnOptions } from '../terminal/terminal-manager'
import { TerminalScreen, tailOf, MAX_CONTEXT_CHARS } from '../terminal/terminal-screen'
import { buildShellEnv, resolveShell, resolveTerminalShell } from '../terminal/shell'
import { resolveSessionCwd, withTerminalCleanup } from '../terminal'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir, homedir } from 'node:os'
import { join } from 'node:path'

class FakePty implements PtyProcess {
  static nextPid = 1000
  readonly pid = FakePty.nextPid++
  written: string[] = []
  sizes: Array<[number, number]> = []
  killed = false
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
  write(data: string) { this.written.push(data) }
  resize(cols: number, rows: number) { this.sizes.push([cols, rows]) }
  kill() { this.killed = true }
  emit(data: string) { for (const l of this.dataListeners) l(data) }
  exit(code: number) { for (const l of this.exitListeners) l({ exitCode: code }) }
}

function setup() {
  const spawned: FakePty[] = []
  const data: Array<[string, string]> = []
  const exits: Array<[string, number]> = []
  const manager = new TerminalManager({
    spawn: (file, args, options) => {
      const pty = new FakePty(file, args, options)
      spawned.push(pty)
      return pty
    },
    resolveCwd: (sessionId) => `/work/${sessionId}`,
    resolveShell: () => ({ file: '/bin/zsh', args: ['-l'] }),
    env: () => ({ TERM: 'xterm-256color' }),
    flushIntervalMs: 1,
  })
  manager.setEvents({
    onData: (sessionId, chunk) => data.push([sessionId, chunk]),
    onExit: (sessionId, code) => exits.push([sessionId, code]),
  })
  return { manager, spawned, data, exits }
}

const tick = (ms = 10) => new Promise(resolve => setTimeout(resolve, ms))

describe('TerminalManager', () => {
  it('starts one shell per session in the session folder and reattaches to it', async () => {
    const { manager, spawned } = setup()
    const info = await manager.open('s1', { cols: 100, rows: 30 })
    expect(spawned).toHaveLength(1)
    expect(spawned[0]!.file).toBe('/bin/zsh')
    expect(spawned[0]!.args).toEqual(['-l'])
    expect(spawned[0]!.options).toMatchObject({ cwd: '/work/s1', cols: 100, rows: 30, name: 'xterm-256color' })
    expect(info).toMatchObject({ sessionId: 's1', cwd: '/work/s1', shell: '/bin/zsh', running: true, exitCode: null })

    const again = await manager.open('s1', { cols: 100, rows: 30 })
    expect(spawned).toHaveLength(1)
    expect(again.pid).toBe(info.pid)

    await manager.open('s2', { cols: 80, rows: 24 })
    expect(spawned).toHaveLength(2)
    expect(spawned[1]!.options.cwd).toBe('/work/s2')
    expect(manager.list().sort()).toEqual(['s1', 's2'])
  })

  it('streams output to views in batches and replays the screen to a view that opens later', async () => {
    const { manager, spawned, data } = setup()
    await manager.open('s1', { cols: 80, rows: 24 })
    spawned[0]!.emit('hello ')
    spawned[0]!.emit('world\r\n')
    await tick()
    expect(data.map(([, d]) => d).join('')).toBe('hello world\r\n')
    expect(data.every(([id]) => id === 's1')).toBe(true)

    const reopened = await manager.open('s1', { cols: 80, rows: 24 })
    expect(reopened.buffer).toContain('hello world')
  })

  it('forwards input and resizes to the shell', async () => {
    const { manager, spawned } = setup()
    await manager.open('s1', { cols: 80, rows: 24 })
    manager.write('s1', 'ls\r')
    manager.resize('s1', 120, 40)
    expect(spawned[0]!.written).toEqual(['ls\r'])
    expect(spawned[0]!.sizes).toEqual([[120, 40]])
    // Opening at another size resizes the running shell
    await manager.open('s1', { cols: 90, rows: 20 })
    expect(spawned[0]!.sizes.at(-1)).toEqual([90, 20])
    // Unknown sessions are ignored
    manager.write('nope', 'x')
    manager.resize('nope', 10, 10)
  })

  it('reports the exit, keeps the output, and restarts in the same folder', async () => {
    const { manager, spawned, exits } = setup()
    await manager.open('s1')
    spawned[0]!.emit('bye\r\n')
    spawned[0]!.exit(3)
    expect(exits).toEqual([['s1', 3]])
    const after = await manager.open('s1')
    expect(after).toMatchObject({ running: false, exitCode: 3 })
    expect(spawned).toHaveLength(1)
    // Input to an exited shell is dropped
    manager.write('s1', 'x')
    expect(spawned[0]!.written).toEqual([])

    const restarted = await manager.restart('s1', { cols: 80, rows: 24 })
    expect(spawned).toHaveLength(2)
    expect(spawned[1]!.options.cwd).toBe('/work/s1')
    expect(restarted).toMatchObject({ running: true, exitCode: null })
    expect(restarted.buffer).not.toContain('bye')
  })

  it('kills the shell on close and on closeAll, and ignores late events from a replaced shell', async () => {
    const { manager, spawned, data } = setup()
    await manager.open('s1')
    await manager.open('s2')
    manager.close('s1')
    expect(spawned[0]!.killed).toBe(true)
    expect(manager.has('s1')).toBe(false)
    spawned[0]!.emit('late')
    await tick()
    expect(data).toEqual([])
    manager.closeAll()
    expect(spawned[1]!.killed).toBe(true)
    expect(manager.list()).toEqual([])
  })

  it('returns the recent output as plain text for #terminal', async () => {
    const { manager, spawned } = setup()
    expect(await manager.getOutput('s1')).toBeNull()
    await manager.open('s1', { cols: 80, rows: 24 })
    spawned[0]!.emit('$ npm test\r\n\x1b[32mPASS\x1b[0m src/a.test.ts\r\n')
    spawned[0]!.emit('progress 10%\rprogress 100%\r\n$ ')
    const output = await manager.getOutput('s1')
    expect(output).toMatchObject({ sessionId: 's1', cwd: '/work/s1', shell: '/bin/zsh', running: true, truncated: false })
    expect(output!.text).toBe('$ npm test\nPASS src/a.test.ts\nprogress 100%\n$')
    expect(output!.lineCount).toBe(4)

    const last = await manager.getOutput('s1', { maxLines: 2 })
    expect(last!.text).toBe('progress 100%\n$')
    expect(last!.truncated).toBe(true)
  })

  it('requires a session id', async () => {
    const { manager } = setup()
    await expect(manager.open('')).rejects.toThrow()
  })
})

describe('TerminalScreen', () => {
  it('drops output cleared from the screen and joins wrapped rows', async () => {
    const screen = new TerminalScreen({ cols: 10, rows: 5 })
    screen.write('old stuff\r\n\x1b[H\x1b[2J\x1b[3J')
    screen.write('abcdefghijklmno\r\nnext')
    expect(await screen.lines()).toEqual(['abcdefghijklmno', 'next'])
    screen.dispose()
  })

  it('serializes the screen for replay', async () => {
    const screen = new TerminalScreen({ cols: 20, rows: 4 })
    screen.write('\x1b[31mred\x1b[0m text')
    const serialized = await screen.serialize()
    expect(serialized).toContain('red')
    expect(serialized).toContain('\x1b[31m')
    screen.dispose()
  })

  it('caps the context by characters as well as lines', () => {
    const long = Array.from({ length: 100 }, (_, i) => `${i}`.padEnd(1000, 'x'))
    const tail = tailOf(long, 100)
    expect(tail.text.length).toBeLessThanOrEqual(MAX_CONTEXT_CHARS)
    expect(tail.truncated).toBe(true)
    expect(tail.text.endsWith(long[99]!)).toBe(true)
    expect(tailOf([], 10)).toEqual({ text: '', lineCount: 0, truncated: false })
  })
})

describe('resolveShell', () => {
  it('uses the override, then the platform default', () => {
    expect(resolveShell('linux', { NEXGILE_TERMINAL_SHELL: '/usr/bin/fish' }, () => true)).toEqual({ file: '/usr/bin/fish', args: [] })
    expect(resolveShell('darwin', { SHELL: '/bin/bash' }, () => true)).toEqual({ file: '/bin/bash', args: ['-l'] })
    expect(resolveShell('darwin', {}, () => false)).toEqual({ file: '/bin/zsh', args: ['-l'] })
    expect(resolveShell('linux', { SHELL: '/usr/bin/zsh' }, () => true)).toEqual({ file: '/usr/bin/zsh', args: [] })
    expect(resolveShell('linux', {}, p => p === '/bin/bash')).toEqual({ file: '/bin/bash', args: [] })
    expect(resolveShell('linux', {}, () => false)).toEqual({ file: '/bin/sh', args: [] })
    const win = resolveShell('win32', { SystemRoot: 'C:\\Windows' }, () => true)
    expect(win.file.toLowerCase()).toContain('powershell.exe')
    expect(win.args).toEqual(['-NoLogo'])
    expect(resolveShell('win32', { ComSpec: 'C:\\Windows\\system32\\cmd.exe' }, () => false)).toEqual({ file: 'C:\\Windows\\system32\\cmd.exe', args: [] })
  })

  it('starts the default terminal profile (#32), unless NEXGILE_TERMINAL_SHELL overrides it', () => {
    const wsl = { id: 'wsl' as const, label: 'WSL', path: 'C:\\Windows\\System32\\wsl.exe', family: 'wsl' as const, terminalArgs: [] }
    const gitBash = { id: 'git-bash' as const, label: 'Git Bash', path: 'C:\\Git\\bin\\bash.exe', family: 'posix' as const, terminalArgs: ['--login', '-i'] }
    expect(resolveTerminalShell(wsl, 'win32', {}, () => true)).toEqual({ file: wsl.path, args: [] })
    expect(resolveTerminalShell(gitBash, 'win32', {}, () => true)).toEqual({ file: gitBash.path, args: ['--login', '-i'] })
    expect(resolveTerminalShell(gitBash, 'win32', { NEXGILE_TERMINAL_SHELL: 'nu' }, () => true)).toEqual({ file: 'nu', args: [] })
    // Automatic: the previous choice
    expect(resolveTerminalShell(null, 'linux', { SHELL: '/usr/bin/zsh' }, () => true)).toEqual({ file: '/usr/bin/zsh', args: [] })
  })

  it('builds the shell environment', () => {
    const env = buildShellEnv({ PATH: '/bin', ELECTRON_RUN_AS_NODE: '1', NODE_OPTIONS: '--x', LANG: 'de_DE.UTF-8' }, { appVersion: '1.2.3', sessionId: 's1' })
    expect(env).toMatchObject({ PATH: '/bin', TERM: 'xterm-256color', COLORTERM: 'truecolor', TERM_PROGRAM: 'NexgileCode', TERM_PROGRAM_VERSION: '1.2.3', NEXGILE_SESSION_ID: 's1', LANG: 'de_DE.UTF-8' })
    expect(env.ELECTRON_RUN_AS_NODE).toBeUndefined()
    expect(env.NODE_OPTIONS).toBeUndefined()
    expect(buildShellEnv({}).LANG).toBe('en_US.UTF-8')
  })
})

describe('resolveSessionCwd', () => {
  it('prefers the working directory, then the session folder, then home', () => {
    const base = mkdtempSync(join(tmpdir(), 'terminal-cwd-'))
    try {
      const work = join(base, 'work')
      const folder = join(base, 'session')
      mkdirSync(work)
      mkdirSync(folder)
      const lookup = (wd?: string, sf?: string | null) => ({
        getSessionWorkingDirectory: () => wd,
        getSessionPath: () => sf ?? null,
      })
      expect(resolveSessionCwd('s', lookup(work, folder))).toBe(work)
      expect(resolveSessionCwd('s', lookup(join(base, 'missing'), folder))).toBe(folder)
      expect(resolveSessionCwd('s', lookup(undefined, null))).toBe(homedir())
      expect(resolveSessionCwd('s', null)).toBe(homedir())
    } finally {
      rmSync(base, { recursive: true, force: true })
    }
  })
})

describe('withTerminalCleanup', () => {
  it('passes every event through', () => {
    const calls: unknown[][] = []
    const sink = withTerminalCleanup((...args) => { calls.push(args) })
    sink(RPC_CHANNELS.sessions.EVENT, { to: 'all' }, { type: 'session_deleted', sessionId: 'gone' })
    sink('other:channel', { to: 'all' }, 1)
    expect(calls).toHaveLength(2)
  })
})
