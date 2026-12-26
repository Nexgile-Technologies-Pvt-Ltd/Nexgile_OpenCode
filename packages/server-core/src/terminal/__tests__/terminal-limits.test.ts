/**
 * The terminal limits (RUN-07 step 6) on fake PTYs: 64 KiB a write (N1, C8), 16 terminals a
 * runner and one shell a session (N2), 4 dev servers a session (C9), 1 MB/s of output to views
 * (C7). Without limits (desktop) nothing changes.
 */
import { describe, expect, it } from 'bun:test'
import {
  CLOUD_TERMINAL_LIMITS,
  INPUT_TOO_LARGE_MESSAGE,
  TerminalLimitError,
  TerminalManager,
  taskLimitMessage,
  terminalLimitMessage,
  type PtyProcess,
  type PtySpawnOptions,
  type TaskSpawn,
  type TerminalLimits,
} from '../terminal-manager'
import { createDevServerHost } from '../dev-servers'

class FakePty implements PtyProcess {
  static nextPid = 12000
  readonly pid = FakePty.nextPid++
  written: string[] = []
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
  resize() {}
  kill() { queueMicrotask(() => this.exit(143)) }
  emit(data: string) { for (const l of this.dataListeners) l(data) }
  exit(code: number) { for (const l of this.exitListeners) l({ exitCode: code }) }
}

const TASK: TaskSpawn = { file: 'bwrap', args: ['--', 'bash', '-c', 'x'], env: {}, sandboxed: true }

function setup(limits: TerminalLimits | null = CLOUD_TERMINAL_LIMITS) {
  const spawned: FakePty[] = []
  const data: Array<{ terminalId: string; data: string }> = []
  const manager = new TerminalManager({
    spawn: (file, args, options) => {
      const pty = new FakePty(file, args, options)
      spawned.push(pty)
      return pty
    },
    resolveCwd: () => '/data/workspace',
    resolveShell: async () => ({ file: '/bin/bash', args: ['-l'] }),
    env: () => ({}),
    flushIntervalMs: 1,
    ...(limits ? { limits } : {}),
  })
  manager.setEvents({ onData: (terminalId, chunk) => data.push({ terminalId, data: chunk }), onExit: () => {} })
  const shellOf = (id: string) => spawned.find(p => p.pid === manager.list(id.split(':task:')[0]!).find(t => t.terminalId === id)?.pid)!
  const sentTo = (id: string) => data.filter(d => d.terminalId === id).map(d => d.data).join('')
  return { manager, spawned, data, shellOf, sentTo }
}

const caught = (run: () => unknown): TerminalLimitError | null => {
  try {
    run()
    return null
  } catch (error) {
    return error as TerminalLimitError
  }
}

describe('the cloud limits', () => {
  it('are the issue\'s numbers', () => {
    expect(CLOUD_TERMINAL_LIMITS).toEqual({ maxTerminals: 16, maxTasksPerSession: 4, maxWriteBytes: 65536, outputBytesPerSecond: 1_000_000 })
    expect(Object.isFrozen(CLOUD_TERMINAL_LIMITS)).toBe(true)
  })
})

describe('64 KiB a write', () => {
  it('N1: a 1 MiB write is refused with the message, and the shell gets nothing', async () => {
    const { manager, shellOf } = setup()
    await manager.open('s1')
    const error = caught(() => manager.write('s1', 'x'.repeat(1024 * 1024)))
    expect(error).toBeInstanceOf(TerminalLimitError)
    expect(error!.code).toBe('input_too_large')
    expect(error!.message).toBe('Input too large for one write.')
    expect(INPUT_TOO_LARGE_MESSAGE).toBe('Input too large for one write.')
    expect(shellOf('s1').written).toEqual([])
    // The terminal still works for reading and listing
    expect(manager.list('s1')).toHaveLength(1)
    expect(await manager.getOutput('s1')).not.toBeNull()
  })

  it('C8: exactly 64 KiB is written; 64 KiB + 1 is refused and nothing is written', async () => {
    const { manager, shellOf } = setup()
    await manager.open('s1')
    manager.write('s1', 'a'.repeat(65536))
    expect(shellOf('s1').written.map(w => w.length)).toEqual([65536])
    expect(caught(() => manager.write('s1', 'a'.repeat(65537)))?.code).toBe('input_too_large')
    expect(shellOf('s1').written).toHaveLength(1)
  })

  it('counts bytes, not characters: 21,846 three-byte characters are over', async () => {
    const { manager, shellOf } = setup()
    await manager.open('s1')
    manager.write('s1', '€'.repeat(21845)) // 65,535 bytes
    expect(caught(() => manager.write('s1', '€'.repeat(21846)))?.code).toBe('input_too_large')
    expect(shellOf('s1').written).toHaveLength(1)
  })

  it('refuses an oversized write to a terminal that does not exist too (no write ever happens)', () => {
    const { manager } = setup()
    expect(caught(() => manager.write('nope', 'x'.repeat(70000)))?.code).toBe('input_too_large')
  })

  it('desktop (no limits) still writes 1 MiB', async () => {
    const { manager, shellOf } = setup(null)
    await manager.open('s1')
    manager.write('s1', 'x'.repeat(1024 * 1024))
    expect(shellOf('s1').written).toHaveLength(1)
  })
})

describe('16 terminals a runner, one shell a session', () => {
  it('N2: the 17th terminal is refused with the limit message', async () => {
    const { manager, spawned } = setup()
    for (let i = 1; i <= 12; i++) await manager.open(`s${i}`)
    for (let i = 1; i <= 4; i++) manager.startTask('s1', `npm run dev${i}`, '/data/workspace', TASK)
    expect(spawned).toHaveLength(16)
    await expect(manager.open('s13')).rejects.toThrow(terminalLimitMessage(16))
    await expect(manager.open('s13')).rejects.toBeInstanceOf(TerminalLimitError)
    expect(caught(() => manager.startTask('s2', 'npm start', '/data/workspace', TASK))?.code).toBe('terminal_limit')
    expect(spawned).toHaveLength(16)
    expect(terminalLimitMessage(16)).toBe('This workspace already has 16 terminals open, the most it allows. Close one to open another.')
  })

  it('N2: a second open of a session gives its one shell, not a second', async () => {
    const { manager, spawned } = setup()
    const first = await manager.open('s1')
    const second = await manager.open('s1')
    expect(second.pid).toBe(first.pid)
    expect(spawned).toHaveLength(1)
    expect(manager.list('s1').filter(t => t.kind === 'shell')).toHaveLength(1)
  })

  it('closing one makes room; an exited terminal still counts until it is closed', async () => {
    const { manager, shellOf } = setup()
    for (let i = 1; i <= 16; i++) await manager.open(`s${i}`)
    shellOf('s1').exit(0)
    await Bun.sleep(1)
    await expect(manager.open('s17')).rejects.toThrow(TerminalLimitError)
    manager.close('s1')
    expect((await manager.open('s17')).running).toBe(true)
  })

  it('an ended task makes room, the oldest first; a running one and an ended shell stay', async () => {
    const { manager, shellOf } = setup()
    for (let i = 1; i <= 12; i++) await manager.open(`s${i}`)
    const tasks = [1, 2, 3, 4].map(i => manager.startTask('chat', `cargo check -p crate${i}`, '/data/workspace', TASK).terminalId)
    for (const id of [tasks[1]!, tasks[3]!, 's1']) shellOf(id).exit(0)
    await Bun.sleep(1)

    expect((await manager.open('s13')).running).toBe(true)
    expect(manager.list('chat').map(t => t.terminalId)).toEqual([tasks[0]!, tasks[2]!, tasks[3]!])
    const next = manager.startTask('other', 'npm start', '/data/workspace', TASK).terminalId
    expect(manager.list('chat').map(t => t.terminalId)).toEqual([tasks[0]!, tasks[2]!])
    expect(manager.list('other').map(t => t.terminalId)).toEqual([next])
    expect(manager.list('s1')).toHaveLength(1)
    await expect(manager.open('s14')).rejects.toThrow(TerminalLimitError)
    expect(manager.stats().terminals).toBe(16)
  })

  it('shells still waiting for their command count, so opens at once cannot pass 16', async () => {
    const { manager } = setup()
    for (let i = 1; i <= 15; i++) await manager.open(`s${i}`)
    const results = await Promise.allSettled([manager.open('a'), manager.open('b'), manager.open('c')])
    expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1)
    expect(results.filter(r => r.status === 'rejected').map(r => (r as PromiseRejectedResult).reason.code)).toEqual(['terminal_limit', 'terminal_limit'])
    expect(manager.stats().terminals).toBe(16)
  })

  it('a restart at the limit still works (the old shell goes first)', async () => {
    const { manager } = setup()
    for (let i = 1; i <= 16; i++) await manager.open(`s${i}`)
    expect((await manager.restart('s1')).running).toBe(true)
  })
})

describe('4 dev servers a session (C9)', () => {
  it('refuses the 5th running dev server in a session with the message', () => {
    const { manager } = setup()
    for (let i = 1; i <= 4; i++) manager.startTask('s1', `server ${i}`, '/data/workspace', TASK)
    const error = caught(() => manager.startTask('s1', 'server 5', '/data/workspace', TASK))
    expect(error?.code).toBe('task_limit')
    expect(error?.message).toBe('This session already runs 4 dev servers, the most it allows. Stop one to start another.')
    expect(taskLimitMessage(4)).toBe(error!.message)
    // Another session has its own 4
    expect(manager.startTask('s2', 'server 1', '/data/workspace', TASK).running).toBe(true)
  })

  it('a stopped dev server does not count', async () => {
    const { manager } = setup()
    const tasks = []
    for (let i = 1; i <= 4; i++) tasks.push(manager.startTask('s1', `server ${i}`, '/data/workspace', TASK))
    await manager.stop(tasks[0]!.terminalId)
    expect(manager.startTask('s1', 'server 5', '/data/workspace', TASK).running).toBe(true)
  })

  it("the agent's dev_server start reports the refusal", async () => {
    const { manager } = setup()
    const host = createDevServerHost({
      manager: () => manager,
      resolveCwd: () => '/tmp',
      createSandbox: () => ({ wrapSpawn: async (file, args) => ({ file: 'bwrap', args: ['--', file, ...args], env: {}, sandboxed: true }), dispose: async () => {} }),
      settle: { maxMs: 1, quietMs: 1 },
    })
    for (let i = 1; i <= 4; i++) await host.start('s1', { command: `bun --version && sleep 60${i}` })
    await expect(host.start('s1', { command: 'bun --version && sleep 605' })).rejects.toThrow(taskLimitMessage(4))
    // The same command again is reused, not refused
    expect((await host.start('s1', { command: 'bun --version && sleep 601' })).reused).toBe(true)
  })
})

describe('1 MB a second of output to views (C7)', () => {
  it('drops output over the cap, reports it once in the stream, and keeps the screen whole', async () => {
    const { manager, shellOf, sentTo } = setup()
    await manager.open('s1', { cols: 80, rows: 24 })
    const line = `${'y'.repeat(98)}\r\n`
    const chunk = line.repeat(1000) // 100,000 bytes
    for (let i = 0; i < 15; i++) shellOf('s1').emit(chunk)
    shellOf('s1').emit('LAST LINE\r\n')
    await Bun.sleep(5)
    const before = sentTo('s1')
    expect(before.length).toBe(1_000_000)
    expect(before).not.toContain('LAST LINE')
    expect(manager.stats().droppedOutputBytes).toBe(500_000 + 11)
    // The notice comes when the second is over
    await Bun.sleep(1100)
    const after = sentTo('s1').slice(before.length)
    expect(after).toContain('[500 KB of output not shown')
    expect(after).toContain('Reopen the terminal to see the screen as it is now.]')
    // The terminal's own screen got every byte
    const output = await manager.getOutput('s1', { maxLines: 5 })
    expect(output!.text.split('\n').at(-1)).toBe('LAST LINE')
    // A new second sends again
    shellOf('s1').emit('next second\r\n')
    await Bun.sleep(5)
    expect(sentTo('s1').endsWith('next second\r\n')).toBe(true)
  })

  it('reports dropped output before the exit', async () => {
    const { manager, shellOf, sentTo } = setup()
    await manager.open('s1')
    shellOf('s1').emit('z'.repeat(1_200_000))
    shellOf('s1').exit(0)
    await Bun.sleep(5)
    expect(sentTo('s1')).toContain('[1.2 MB of output not shown')
  })

  it('desktop (no limits) sends everything', async () => {
    const { manager, shellOf, sentTo } = setup(null)
    await manager.open('s1')
    for (let i = 0; i < 15; i++) shellOf('s1').emit('w'.repeat(100_000))
    await Bun.sleep(5)
    expect(sentTo('s1').length).toBe(1_500_000)
    expect(manager.stats().droppedOutputBytes).toBe(0)
  })
})
