/**
 * An asynchronous `resolveShell` (RUN-07 step 2): the cloud runner asks the command launcher for
 * the sandboxed shell, so a terminal's shell can start a while after `open`. Two opens at once
 * start one shell (C1); a refused shell fails `open` and leaves nothing behind (C2); closing the
 * terminal or its session while the shell is resolved starts nothing.
 */
import { describe, expect, it } from 'bun:test'
import type { TerminalSummary } from '@nexgile/shared/protocol'
import { TerminalManager, type PtyProcess, type PtySpawnOptions, type ShellContext } from '../terminal-manager'
import type { ShellCommand } from '../shell'

class FakePty implements PtyProcess {
  static nextPid = 7000
  readonly pid = FakePty.nextPid++
  killed = false
  private dataListeners: Array<(data: string) => void> = []
  private exitListeners: Array<(e: { exitCode: number; signal?: number }) => void> = []
  constructor(readonly file: string, readonly args: string[], readonly options: PtySpawnOptions) {}
  onData(listener: (data: string) => void) {
    this.dataListeners.push(listener)
    return { dispose: () => { this.dataListeners = this.dataListeners.filter(l => l !== listener) } }
  }
  onExit(listener: (e: { exitCode: number; signal?: number }) => void) {
    this.exitListeners.push(listener)
    return { dispose: () => { this.exitListeners = this.exitListeners.filter(l => l !== listener) } }
  }
  write() {}
  resize() {}
  kill() {
    this.killed = true
    // As node-pty reports a process a signal ended
    queueMicrotask(() => this.exit({ exitCode: 0, signal: 1 }))
  }
  exit(end: { exitCode: number; signal?: number }) { for (const l of this.exitListeners) l(end) }
  emit(data: string) { for (const l of this.dataListeners) l(data) }
}

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

const SHELL: ShellCommand = { file: '/opt/nexgile/bin/limit-run', args: ['bwrap', '--', '/bin/bash', '-l'], shell: '/bin/bash' }

function setup(resolveShell: (context: ShellContext) => ShellCommand | Promise<ShellCommand>) {
  const spawned: FakePty[] = []
  const lists: Array<{ sessionId: string; list: TerminalSummary[] }> = []
  const manager = new TerminalManager({
    spawn: (file, args, options) => {
      const pty = new FakePty(file, args, options)
      spawned.push(pty)
      return pty
    },
    resolveCwd: sessionId => (sessionId === 's2' ? '/data/workspace/app' : '/data/workspace'),
    resolveShell,
    env: sessionId => ({ TERM: 'xterm-256color', NEXGILE_SESSION_ID: sessionId }),
    flushIntervalMs: 1,
  })
  manager.setEvents({ onData: () => {}, onExit: () => {}, onListChanged: (sessionId, list) => lists.push({ sessionId, list }) })
  return { manager, spawned, lists }
}

describe('TerminalManager with an asynchronous resolveShell', () => {
  it('starts the shell the promise names, once it resolves', async () => {
    const shell = deferred<ShellCommand>()
    const { manager, spawned } = setup(() => shell.promise)
    const opening = manager.open('s1', { cols: 100, rows: 40 })
    await Bun.sleep(5)
    expect(spawned).toHaveLength(0)
    expect(manager.has('s1')).toBe(false)
    expect(manager.isStarting('s1')).toBe(true)
    shell.resolve(SHELL)
    const info = await opening
    expect(spawned).toHaveLength(1)
    expect(spawned[0]!.file).toBe(SHELL.file)
    expect(spawned[0]!.args).toEqual(SHELL.args)
    expect(spawned[0]!.options).toMatchObject({ cwd: '/data/workspace', cols: 100, rows: 40 })
    // The header names the shell, not the command that starts it in its sandbox
    expect(info).toMatchObject({ terminalId: 's1', kind: 'shell', shell: '/bin/bash', running: true, pid: spawned[0]!.pid })
    await Bun.sleep(1)
    expect(manager.isStarting('s1')).toBe(false)
  })

  it('says when a program that still runs in a terminal wrote something last', async () => {
    const { manager, spawned } = setup(() => SHELL)
    await manager.open('s1')
    await manager.open('s2')
    expect(manager.lastOutputAt()).toBe(0)
    const before = Date.now()
    spawned[1]!.emit('step 3 of 40')
    expect(manager.lastOutputAt()).toBeGreaterThanOrEqual(before)
    spawned[1]!.exit({ exitCode: 0 })
    expect(manager.lastOutputAt()).toBe(0)
  })

  it("adds the shell's own variables (the sandbox's) to the terminal's environment", async () => {
    const { manager, spawned } = setup(async () => ({ ...SHELL, env: { NEXGILE_SANDBOX: 'bwrap', TERM: 'screen' } }))
    await manager.open('s1')
    expect(spawned[0]!.options.env).toEqual({ TERM: 'screen', NEXGILE_SESSION_ID: 's1', NEXGILE_SANDBOX: 'bwrap' })
  })

  it('C1: two opens at once start one shell, and both get it', async () => {
    const shell = deferred<ShellCommand>()
    let asked = 0
    const { manager, spawned } = setup(() => { asked += 1; return shell.promise })
    const first = manager.open('s1', { cols: 80, rows: 24 })
    const second = manager.open('s1', { cols: 80, rows: 24 })
    shell.resolve(SHELL)
    const [a, b] = await Promise.all([first, second])
    expect(asked).toBe(1)
    expect(spawned).toHaveLength(1)
    expect(a.pid).toBe(spawned[0]!.pid)
    expect(b.pid).toBe(spawned[0]!.pid)
    expect(manager.list('s1')).toHaveLength(1)
  })

  it('C1: the second open still gets the size it asked for', async () => {
    const shell = deferred<ShellCommand>()
    const { manager, spawned } = setup(() => shell.promise)
    const first = manager.open('s1', { cols: 80, rows: 24 })
    const second = manager.open('s1', { cols: 132, rows: 50 })
    shell.resolve(SHELL)
    await first
    await second
    expect(spawned).toHaveLength(1)
    expect((await manager.open('s1', { cols: 132, rows: 50 })).pid).toBe(spawned[0]!.pid)
  })

  it('C2: a refused shell fails open with the reason and leaves no terminal', async () => {
    const { manager, spawned, lists } = setup(async () => { throw new Error('The sandbox is required and not available here.') })
    await expect(manager.open('s1')).rejects.toThrow('The sandbox is required and not available here.')
    expect(spawned).toHaveLength(0)
    expect(manager.has('s1')).toBe(false)
    expect(manager.isStarting('s1')).toBe(false)
    expect(manager.list('s1')).toEqual([])
    expect(lists).toEqual([])
  })

  it('C2: a resolveShell that throws at once fails open the same way', async () => {
    const { manager, spawned } = setup(() => { throw new Error('launcher refused') })
    await expect(manager.open('s1')).rejects.toThrow('launcher refused')
    expect(spawned).toHaveLength(0)
    expect(manager.has('s1')).toBe(false)
  })

  it('C2: the next open after a refusal works', async () => {
    let refuse = true
    const { manager, spawned } = setup(async () => {
      if (refuse) throw new Error('launcher refused')
      return SHELL
    })
    await expect(manager.open('s1')).rejects.toThrow('launcher refused')
    refuse = false
    const info = await manager.open('s1')
    expect(info.running).toBe(true)
    expect(spawned).toHaveLength(1)
  })

  it('both waiting opens fail when the shell is refused', async () => {
    const shell = deferred<ShellCommand>()
    let asked = 0
    const { manager, spawned } = setup(() => { asked += 1; return asked === 1 ? shell.promise : Promise.reject(new Error('still refused')) })
    const first = manager.open('s1').catch((error: Error) => error)
    const second = manager.open('s1').catch((error: Error) => error)
    shell.reject(new Error('launcher refused'))
    expect((await first as Error).message).toBe('launcher refused')
    // The second open runs after the first failed, and asks again
    expect((await second as Error).message).toBe('still refused')
    expect(spawned).toHaveLength(0)
  })

  for (const [name, close] of [
    ['close', (m: TerminalManager) => m.close('s1')],
    ['closeSession', (m: TerminalManager) => m.closeSession('s1')],
    ['closeAll', (m: TerminalManager) => m.closeAll()],
  ] as const) {
    it(`${name} while the shell is being resolved starts nothing`, async () => {
      const shell = deferred<ShellCommand>()
      const { manager, spawned } = setup(() => shell.promise)
      const opening = manager.open('s1')
      await Bun.sleep(1)
      close(manager)
      shell.resolve(SHELL)
      await expect(opening).rejects.toThrow('This terminal was closed')
      expect(spawned).toHaveLength(0)
      expect(manager.has('s1')).toBe(false)
      // A later open starts a shell again
      const reopened = manager.open('s1')
      shell.resolve(SHELL)
      expect((await reopened).running).toBe(true)
      expect(spawned).toHaveLength(1)
    })
  }

  it("closing another session's terminal leaves a pending start alone", async () => {
    const shell = deferred<ShellCommand>()
    const { manager, spawned } = setup(() => shell.promise)
    const opening = manager.open('s1')
    await Bun.sleep(1)
    manager.close('s2')
    manager.closeSession('s2')
    shell.resolve(SHELL)
    expect((await opening).running).toBe(true)
    expect(spawned).toHaveLength(1)
  })

  it('restart while an open is starting waits for it, then starts a fresh shell', async () => {
    const shell = deferred<ShellCommand>()
    let asked = 0
    const { manager, spawned } = setup(() => { asked += 1; return asked === 1 ? shell.promise : SHELL })
    const opening = manager.open('s1')
    const restarting = manager.restart('s1')
    shell.resolve(SHELL)
    const opened = await opening
    const restarted = await restarting
    expect(spawned).toHaveLength(2)
    expect(opened.pid).toBe(spawned[0]!.pid)
    expect(spawned[0]!.killed).toBe(true)
    expect(restarted.pid).toBe(spawned[1]!.pid)
    expect(manager.list('s1').map(t => t.pid)).toEqual([spawned[1]!.pid])
  })

  it('a restart whose new shell is refused ends the old one and drops it from the list', async () => {
    let refuse = false
    const { manager, spawned, lists } = setup(async () => {
      if (refuse) throw new Error('launcher refused')
      return SHELL
    })
    await manager.open('s1')
    refuse = true
    await expect(manager.restart('s1')).rejects.toThrow('launcher refused')
    expect(spawned[0]!.killed).toBe(true)
    expect(manager.has('s1')).toBe(false)
    expect(lists.at(-1)).toEqual({ sessionId: 's1', list: [] })
  })

  it('a task terminal opens without asking for a shell', async () => {
    let asked = 0
    const { manager, spawned } = setup(() => { asked += 1; return SHELL })
    const task = manager.startTask('s1', 'bun --version && sleep 600', '/data/workspace', {
      file: 'bwrap', args: ['--', 'bash', '-c', 'bun --version && sleep 600'], env: {}, sandboxed: true,
    })
    const info = await manager.open(task.terminalId)
    expect(info.kind).toBe('task')
    expect(asked).toBe(0)
    expect(spawned).toHaveLength(1)
  })

  it('gives resolveShell the session, its folder and the environment, and adds the shell\'s own variables on top (RUN-07 step 4)', async () => {
    const asked: ShellContext[] = []
    const { manager, spawned } = setup((context) => {
      asked.push(context)
      // The runner's launcher answers with the environment it built from the one it was given
      return { ...SHELL, env: { ...context.env, NEXGILE_SANDBOX: 'bwrap', TERM: 'xterm-256color' } }
    })
    await manager.open('s2')
    expect(asked).toEqual([{ sessionId: 's2', cwd: '/data/workspace/app', env: { TERM: 'xterm-256color', NEXGILE_SESSION_ID: 's2' } }])
    expect(spawned[0]!.options.cwd).toBe('/data/workspace/app')
    expect(spawned[0]!.options.env).toEqual({ TERM: 'xterm-256color', NEXGILE_SESSION_ID: 's2', NEXGILE_SANDBOX: 'bwrap' })
    // A change the launcher makes to the context's copy never reaches the next shell's environment
    asked[0]!.env.CHANGED = '1'
    await manager.open('s1')
    expect(asked[1]!.env).toEqual({ TERM: 'xterm-256color', NEXGILE_SESSION_ID: 's1' })
  })

  it('lists a shell the launcher wrapped as sandboxed, and one it did not as not', async () => {
    const { manager } = setup(context => ({ ...SHELL, ...(context.sessionId === 's2' ? { sandboxed: true } : {}) }))
    await manager.open('s1')
    await manager.open('s2')
    expect(manager.list('s1').map(t => [t.kind, t.sandboxed])).toEqual([['shell', false]])
    expect(manager.list('s2').map(t => [t.kind, t.sandboxed])).toEqual([['shell', true]])
  })

  it('without resolveShell the shell is the automatic choice, as on the desktop', async () => {
    const spawned: FakePty[] = []
    const manager = new TerminalManager({
      spawn: (file, args, options) => {
        const pty = new FakePty(file, args, options)
        spawned.push(pty)
        return pty
      },
      resolveCwd: () => '/tmp',
    })
    await manager.open('s1')
    expect(spawned[0]!.file.length).toBeGreaterThan(0)
    expect(spawned[0]!.options.env.NEXGILE_SESSION_ID).toBe('s1')
    manager.closeAll()
  })
})

describe('how a program ended', () => {
  const start = async () => {
    const { manager, spawned } = setup(() => SHELL)
    const { terminalId } = manager.startTask('s1', 'npm run dev', '/data/workspace', { file: '/bin/bash', args: ['-c', 'npm run dev'], env: {}, sandboxed: false })
    return { manager, pty: spawned[0]!, code: () => manager.list('s1').find(terminal => terminal.terminalId === terminalId)?.exitCode, terminalId }
  }

  it('one somebody stopped is stopped, not one that ended without an error', async () => {
    const { manager, code, terminalId } = await start()
    expect((await manager.stop(terminalId))?.exitCode).toBe(143)
    expect(code()).toBe(143)
  })

  it('one killed because the memory ran out has the code a shell gives it', async () => {
    const { pty, code } = await start()
    pty.exit({ exitCode: 0, signal: 9 })
    expect(code()).toBe(137)
  })

  it('one that ends by itself keeps its own code', async () => {
    const { pty, code } = await start()
    pty.exit({ exitCode: 3 })
    expect(code()).toBe(3)
  })
})
