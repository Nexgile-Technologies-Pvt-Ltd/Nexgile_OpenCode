import { describe, expect, it } from 'bun:test'
import { TerminalManager, type PtyProcess, type PtySpawnOptions } from '../terminal/terminal-manager'
import { TerminalScreen, tailOf, MAX_CONTEXT_CHARS } from '../terminal/terminal-screen'
import { buildShellEnv, resolveShell, resolveTerminalShell } from '../terminal/shell'
import { resolveSessionCwd, withTerminalCleanup } from '../terminal'
import { RPC_CHANNELS, type TerminalSummary } from '@nexgile/shared/protocol'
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
  killSignals: Array<string | undefined> = []
  /** Exit when killed (a real process does; tests of a stuck process turn it off) */
  exitOnKill: boolean | 'sigkill' = true
  kill(signal?: string) {
    this.killed = true
    this.killSignals.push(signal)
    if (this.exitOnKill === true || (this.exitOnKill === 'sigkill' && signal === 'SIGKILL')) queueMicrotask(() => this.exit(signal === 'SIGKILL' ? 137 : 143))
  }
  emit(data: string) { for (const l of this.dataListeners) l(data) }
  exit(code: number) { for (const l of this.exitListeners) l({ exitCode: code }) }
}

function setup() {
  const spawned: FakePty[] = []
  const data: Array<[string, string]> = []
  const exits: Array<[string, number]> = []
  const lists: Array<[string, TerminalSummary[]]> = []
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
    onListChanged: (sessionId, list) => lists.push([sessionId, list]),
  })
  return { manager, spawned, data, exits, lists }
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
    expect(manager.ids().sort()).toEqual(['s1', 's2'])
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
    expect(manager.ids()).toEqual([])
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

  it('lists a session\'s terminals, shell first, and reports list changes', async () => {
    const { manager, lists } = setup()
    const spawn = { file: '/bin/bash', args: ['-c', 'npm run dev'], env: { A: '1' }, sandboxed: false }
    const task = manager.startTask('s1', 'npm run dev', '/work/s1', spawn)
    await manager.open('s1')
    expect(manager.list('s1').map(t => [t.kind, t.name])).toEqual([['shell', 'Terminal'], ['task', 'Nexgile: npm run dev']])
    expect(task).toMatchObject({ sessionId: 's1', kind: 'task', command: 'npm run dev', cwd: '/work/s1', running: true, exitCode: null, sandboxed: false })
    expect(task.terminalId).toMatch(/^s1:task:\d+$/)
    expect(manager.list('s2')).toEqual([])
    expect(lists.map(([id, list]) => [id, list.length])).toEqual([['s1', 1], ['s1', 2]])
  })

  it('runs a task with its own spawn and finds it while it runs', async () => {
    const { manager, spawned } = setup()
    const spawn = { file: 'bwrap', args: ['--', 'bash', '-c', 'npm  run dev'], env: { NEXGILE_SANDBOX: 'bwrap' }, sandboxed: true }
    const task = manager.startTask('s1', 'npm  run dev', '/work/app', spawn, { cols: 100, rows: 20 })
    expect(spawned[0]!.file).toBe('bwrap')
    expect(spawned[0]!.args).toEqual(spawn.args)
    expect(spawned[0]!.options).toMatchObject({ cwd: '/work/app', cols: 100, rows: 20, env: spawn.env })
    expect(task.sandboxed).toBe(true)
    // Same command (whitespace aside) in the same folder: found; another folder or session: not
    expect(manager.findRunningTask('s1', 'npm run dev', '/work/app/')?.terminalId).toBe(task.terminalId)
    expect(manager.findRunningTask('s1', 'npm run dev', '/work/other')).toBeNull()
    expect(manager.findRunningTask('s2', 'npm run dev', '/work/app')).toBeNull()
    spawned[0]!.exit(1)
    expect(manager.findRunningTask('s1', 'npm run dev', '/work/app')).toBeNull()
    // Starting it again replaces the exited terminal instead of piling up tabs
    const again = manager.startTask('s1', 'npm run dev', '/work/app', spawn)
    expect(again.terminalId).not.toBe(task.terminalId)
    expect(manager.list('s1').filter(t => t.kind === 'task').map(t => t.terminalId)).toEqual([again.terminalId])
  })

  it('opens a task view without starting a shell, and restart re-runs the command', async () => {
    const { manager, spawned } = setup()
    const spawn = { file: '/bin/bash', args: ['-c', 'npm start'], env: {}, sandboxed: false }
    const task = manager.startTask('s1', 'npm start', '/work/s1', spawn)
    spawned[0]!.emit('listening on 3000\r\n')
    const info = await manager.open(task.terminalId)
    expect(spawned).toHaveLength(1)
    expect(info).toMatchObject({ terminalId: task.terminalId, kind: 'task', name: 'Nexgile: npm start', command: 'npm start', running: true })
    expect(info.buffer).toContain('listening on 3000')
    const restarted = await manager.restart(task.terminalId)
    expect(spawned).toHaveLength(2)
    expect(spawned[0]!.killed).toBe(true)
    expect(spawned[1]!.args).toEqual(['-c', 'npm start'])
    expect(restarted).toMatchObject({ terminalId: task.terminalId, kind: 'task', running: true })
    // A closed task can't be reopened as a shell
    manager.close(task.terminalId)
    await expect(manager.open(task.terminalId)).rejects.toThrow()
    await expect(manager.restart(task.terminalId)).rejects.toThrow()
  })

  it('stops a task but keeps its tab and output, forcing a stuck process', async () => {
    const { manager, spawned, exits } = setup()
    const spawn = { file: '/bin/bash', args: ['-c', 'serve'], env: {}, sandboxed: false }
    const task = manager.startTask('s1', 'serve', '/work/s1', spawn)
    spawned[0]!.emit('ready\r\n')
    const stopped = await manager.stop(task.terminalId)
    expect(stopped).toMatchObject({ terminalId: task.terminalId, running: false, exitCode: 143 })
    expect(exits).toEqual([[task.terminalId, 143]])
    expect((await manager.getOutput(task.terminalId))!.text).toBe('ready')
    expect(await manager.stop('nope')).toBeNull()

    const stuck = manager.startTask('s1', 'stuck', '/work/s1', { ...spawn, args: ['-c', 'stuck'] })
    spawned[1]!.exitOnKill = 'sigkill'
    const forced = await manager.stop(stuck.terminalId, 20)
    expect(spawned[1]!.killSignals).toEqual([undefined, 'SIGKILL'])
    // also a forced one was stopped by the person, and is no program that crashed
    expect(forced).toMatchObject({ running: false, exitCode: 143 })
  })

  it('ends a task\'s whole process tree on stop and close, when the host says how (Windows)', async () => {
    const ended: number[] = []
    const spawned: FakePty[] = []
    const manager = new TerminalManager({
      spawn: (file, args, options) => {
        const pty = new FakePty(file, args, options)
        spawned.push(pty)
        return pty
      },
      resolveCwd: (sessionId) => `/work/${sessionId}`,
      killTree: (pid) => ended.push(pid),
      flushIntervalMs: 1,
    })
    manager.setEvents({ onData: () => {}, onExit: () => {} })
    const spawn = { file: 'cmd.exe', args: ['/d', '/s', '/c', 'serve'], env: {}, sandboxed: false }
    const task = manager.startTask('s1', 'serve', '/work/s1', spawn)
    await manager.stop(task.terminalId)
    expect(ended).toEqual([spawned[0]!.pid])
    expect(spawned[0]!.killed).toBe(true)
    manager.startTask('s1', 'other', '/work/s1', { ...spawn, args: ['/d', '/s', '/c', 'other'] })
    manager.closeSession('s1')
    expect(ended).toEqual([spawned[0]!.pid, spawned[1]!.pid])
  })

  it('waits for a started process to settle', async () => {
    const { manager, spawned } = setup()
    const task = manager.startTask('s1', 'dev', '/work/s1', { file: 'sh', args: [], env: {}, sandboxed: false })
    const started = Date.now()
    setTimeout(() => spawned[0]!.emit('compiling\r\n'), 10)
    setTimeout(() => spawned[0]!.emit('ready\r\n'), 30)
    await manager.waitForOutputToSettle(task.terminalId, { maxMs: 2000, quietMs: 250, pollMs: 5 })
    const waited = Date.now() - started
    // The quiet counts from the last output, and a busy machine brings that late
    expect(waited).toBeGreaterThanOrEqual(270)
    expect(waited).toBeLessThan(1000)
    // No output at all: gives up after maxMs; an exited process returns at once
    const silent = manager.startTask('s1', 'silent', '/work/s1', { file: 'sh', args: [], env: {}, sandboxed: false })
    const t0 = Date.now()
    await manager.waitForOutputToSettle(silent.terminalId, { maxMs: 50, quietMs: 10, pollMs: 5 })
    expect(Date.now() - t0).toBeLessThan(500)
    spawned[1]!.exit(0)
    const t1 = Date.now()
    await manager.waitForOutputToSettle(silent.terminalId, { maxMs: 5000 })
    expect(Date.now() - t1).toBeLessThan(100)
  })

  it('closes all of a deleted session\'s terminals', async () => {
    const { manager, spawned, lists } = setup()
    await manager.open('s1')
    manager.startTask('s1', 'a', '/work/s1', { file: 'sh', args: [], env: {}, sandboxed: false })
    await manager.open('s2')
    lists.length = 0
    manager.closeSession('s1')
    expect(spawned[0]!.killed && spawned[1]!.killed).toBe(true)
    expect(spawned[2]!.killed).toBe(false)
    expect(manager.ids()).toEqual(['s2'])
    expect(lists).toEqual([['s1', []]])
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

  // As bash and vim count it: with one column, the emoji covered the next character and the cursor was off behind it
  it('gives an emoji two columns', async () => {
    const screen = new TerminalScreen({ cols: 10, rows: 4 })
    screen.write('😀é\x1b[3Gx')
    expect(await screen.lines()).toEqual(['😀x'])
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
    // A locale the system has: with one that is not installed bash takes a typed "ä" for a key command (#1110)
    expect(buildShellEnv({}, { platform: 'darwin' }).LANG).toBe('en_US.UTF-8')
    expect(buildShellEnv({}, { platform: 'linux' }).LANG).toBe('C.UTF-8')
    expect(buildShellEnv({ LC_CTYPE: 'sv_SE.UTF-8' }, { platform: 'linux' }).LANG).toBeUndefined()
  })

  // QA 2026-11-10 item 17: PowerShell wrote Microsoft\Windows\PowerShell\ModuleAnalysisCache into the
  // project when Windows could not resolve LocalApplicationData
  it('gives Windows shells an absolute PowerShell module analysis cache path', () => {
    const win = (env: Record<string, string>) => buildShellEnv(env, { platform: 'win32' }).PSModuleAnalysisCachePath
    expect(win({ LOCALAPPDATA: 'C:\\Users\\qa\\AppData\\Local' })).toBe('C:\\Users\\qa\\AppData\\Local\\Microsoft\\Windows\\PowerShell\\ModuleAnalysisCache')
    // No usable LOCALAPPDATA: under the profile folder
    expect(win({ LOCALAPPDATA: '', USERPROFILE: 'D:\\Profiles\\qa' })).toBe('D:\\Profiles\\qa\\AppData\\Local\\Microsoft\\Windows\\PowerShell\\ModuleAnalysisCache')
    expect(win({ LOCALAPPDATA: 'relative\\dir', USERPROFILE: 'D:\\Profiles\\qa' })).toBe('D:\\Profiles\\qa\\AppData\\Local\\Microsoft\\Windows\\PowerShell\\ModuleAnalysisCache')
    // The user's own setting wins, and nothing is guessed without an absolute folder
    expect(win({ PSModuleAnalysisCachePath: 'E:\\cache', LOCALAPPDATA: 'C:\\L' })).toBe('E:\\cache')
    expect(win({})).toBeUndefined()
    // Other platforms are left alone
    expect(buildShellEnv({ LOCALAPPDATA: 'C:\\L' }, { platform: 'linux' }).PSModuleAnalysisCachePath).toBeUndefined()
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
