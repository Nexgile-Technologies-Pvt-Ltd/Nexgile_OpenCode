/**
 * The dev-server host's inbound sockets (RUN-17 step 2) on fake PTYs and a fake sandbox: each start asks its
 * sandbox for an inbound socket with an id of its own; a socket the sandbox made is listed by `inboundSockets()`
 * while its dev server runs (owner, terminal, path, start time) and its folder is removed once the terminal is
 * gone (closed, replaced by a new run of the same command, its session closed, the host closed) or when the start
 * is refused. A sandbox that makes none (`blocked` or `open` network) lists nothing, and the desktop, which does
 * not pass `inbound`, asks for none.
 */
import { afterAll, describe, expect, it } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import type { WrapSpawnExtra } from '@nexgile/shared/sandbox'
import { CLOUD_TERMINAL_LIMITS, TerminalManager, taskLimitMessage, type PtyProcess, type PtySpawnOptions } from '../terminal-manager'
import { createDevServerHost } from '../dev-servers'

const work = mkdtempSync(join(tmpdir(), 'nx-inbound-host-'))
afterAll(() => rmSync(work, { recursive: true, force: true }))

class FakePty implements PtyProcess {
  static nextPid = 22000
  readonly pid = FakePty.nextPid++
  private exitListeners: Array<(e: { exitCode: number }) => void> = []
  private dataListeners: Array<(data: string) => void> = []
  onData(listener: (data: string) => void) {
    this.dataListeners.push(listener)
    return { dispose: () => { this.dataListeners = this.dataListeners.filter(l => l !== listener) } }
  }
  print(data: string) { for (const l of this.dataListeners) l(data) }
  onExit(listener: (e: { exitCode: number }) => void) {
    this.exitListeners.push(listener)
    return { dispose: () => { this.exitListeners = this.exitListeners.filter(l => l !== listener) } }
  }
  write() {}
  resize() {}
  kill() { queueMicrotask(() => this.exit(143)) }
  exit(code: number) { for (const l of this.exitListeners) l({ exitCode: code }) }
}

let hostCount = 0
function setup(options: { makesSockets?: boolean; inbound?: boolean; idleSandboxMs?: number } = {}) {
  hostCount += 1
  const base = join(work, `h${hostCount}`)
  const spawned: FakePty[] = []
  const spawnedEnvs: Array<Record<string, string | undefined>> = []
  const manager = new TerminalManager({
    spawn: (_file: string, _args: string[], spawnOptions: PtySpawnOptions) => {
      const pty = new FakePty()
      spawnedEnvs.push(spawnOptions.env)
      spawned.push(pty)
      return pty
    },
    resolveCwd: () => '/data/workspace',
    resolveShell: async () => ({ file: '/bin/bash', args: ['-l'] }),
    env: () => ({}),
    flushIntervalMs: 1,
    limits: CLOUD_TERMINAL_LIMITS,
  })
  manager.setEvents({ onData: () => {}, onExit: () => {} })
  /** What each `wrapSpawn` was given, by session. */
  const extras: Array<{ sessionId: string; extra?: WrapSpawnExtra }> = []
  /** The sessions whose sandbox was removed. */
  const removed: string[] = []
  const host = createDevServerHost({
    manager: () => manager,
    resolveCwd: () => '/tmp',
    createSandbox: sessionId => ({
      wrapSpawn: async (file, args, _cwd, extra) => {
        extras.push({ sessionId, ...(extra ? { extra } : {}) })
        if (options.makesSockets === false || !extra?.inbound) return { file: 'bwrap', args: ['--', file, ...args], env: {}, sandboxed: true }
        const dir = join(base, 'inbound', extra.inbound.id)
        mkdirSync(dir, { recursive: true, mode: 0o700 })
        return { file: 'bwrap', args: ['--', file, ...args], env: {}, sandboxed: true, inboundSocket: join(dir, 'in.sock') }
      },
      dispose: async () => { removed.push(sessionId) },
    }),
    ...(options.idleSandboxMs ? { idleSandboxMs: options.idleSandboxMs } : {}),
    settle: { maxMs: 1, quietMs: 1 },
    inbound: options.inbound ?? true,
  })
  const ptyOf = (terminalId: string, owner: string) => spawned.find(p => p.pid === manager.list(owner).find(t => t.terminalId === terminalId)?.pid)!
  return { manager, host, extras, ptyOf, spawnedEnvs, removed }
}

describe('the sandbox of a session\'s dev servers', () => {
  it('goes with its /tmp some time after the last command ended, not while one runs, and only once (#1111)', async () => {
    const { host, ptyOf, removed } = setup({ idleSandboxMs: 60 })
    const build = await host.start('s1', { command: './gradlew test' })
    await host.start('s2', { command: 'bun run dev' })
    await Bun.sleep(200)
    expect(removed).toEqual([])
    ptyOf(build.server.id, 's1').exit(0)
    await Bun.sleep(20)
    expect(removed).toEqual([])
    await Bun.sleep(250)
    expect(removed).toEqual(['s1'])
    // The next command of the chat gets a new one, which goes with the chat
    await host.start('s1', { command: './gradlew test' })
    host.closeSession('s1')
    host.closeAll()
    expect(removed).toEqual(['s1', 's1', 's2'])
  })
})

describe('the dev-server host\'s inbound sockets', () => {
  it('asks each start for a socket with an id of its own, and lists the running ones with owner and start time', async () => {
    const { host, extras } = setup()
    const before = Date.now()
    const one = await host.start('s1', { command: 'bun run dev' })
    const two = await host.start('s2', { command: 'bun run dev' })
    const ids = extras.map(e => e.extra?.inbound?.id)
    expect(ids).toHaveLength(2)
    for (const id of ids) expect(id).toMatch(/^[0-9a-f]{12}$/)
    expect(ids[0]).not.toBe(ids[1])

    const listed = host.inboundSockets()
    expect(listed.map(s => s.owner).sort()).toEqual(['s1', 's2'])
    for (const entry of listed) {
      expect(basename(entry.socket)).toBe('in.sock')
      expect(entry.startedAt).toBeGreaterThanOrEqual(before - 1000)
      expect(existsSync(join(entry.socket, '..'))).toBe(true)
    }
    expect(listed.find(s => s.owner === 's1')!.terminalId).toBe(one.server.id)
    expect(listed.find(s => s.owner === 's2')!.terminalId).toBe(two.server.id)

    // A running command started again is reused: no second sandbox start, no second socket
    expect((await host.start('s1', { command: 'bun run dev' })).reused).toBe(true)
    expect(extras).toHaveLength(2)
    expect(host.inboundSockets()).toHaveLength(2)
  })

  it('lists nothing where the sandbox makes no socket (desktop, blocked or open network)', async () => {
    const { host, extras } = setup({ makesSockets: false })
    await host.start('s1', { command: 'bun run dev' })
    expect(extras[0]!.extra?.inbound?.id).toMatch(/^[0-9a-f]{12}$/)
    expect(host.inboundSockets()).toEqual([])
  })

  it('the desktop (no `inbound` option) asks for no socket, so its dev servers start as before', async () => {
    const { host, extras } = setup({ inbound: false })
    await host.start('s1', { command: 'bun run dev' })
    expect(extras).toEqual([{ sessionId: 's1', extra: {} }])
    expect(host.inboundSockets()).toEqual([])
  })

  it('leaves out a stopped dev server, and removes its folder once the terminal is closed', async () => {
    const { host, manager } = setup()
    const started = await host.start('s1', { command: 'bun run dev' })
    const [entry] = host.inboundSockets()
    await host.stop('s1', started.server.id)
    expect(host.inboundSockets()).toEqual([])
    // Stopped, the terminal keeps its tab; its socket's folder goes with the tab
    expect(existsSync(join(entry!.socket, '..'))).toBe(true)
    manager.close(entry!.terminalId)
    expect(host.inboundSockets()).toEqual([])
    expect(existsSync(join(entry!.socket, '..'))).toBe(false)
  })

  it('a new run of an exited command replaces its socket: the old folder goes, the new one is listed', async () => {
    const { host, ptyOf } = setup()
    await host.start('s1', { command: 'bun run dev' })
    const [old] = host.inboundSockets()
    ptyOf(old!.terminalId, 's1').exit(1)
    await new Promise(resolve => setTimeout(resolve, 5))
    const again = await host.start('s1', { command: 'bun run dev' })
    expect(again.reused).toBe(false)
    const listed = host.inboundSockets()
    expect(listed).toHaveLength(1)
    expect(listed[0]!.terminalId).toBe(again.server.id)
    expect(listed[0]!.socket).not.toBe(old!.socket)
    expect(existsSync(join(old!.socket, '..'))).toBe(false)
  })

  it('closing a session removes its sockets only; closing the host removes all', async () => {
    const { host } = setup()
    await host.start('s1', { command: 'bun run dev' })
    await host.start('s2', { command: 'bun run dev' })
    const [s1, s2] = ['s1', 's2'].map(owner => host.inboundSockets().find(s => s.owner === owner)!)
    host.closeSession('s1')
    expect(existsSync(join(s1!.socket, '..'))).toBe(false)
    expect(host.inboundSockets().map(s => s.owner)).toEqual(['s2'])
    host.closeAll()
    expect(existsSync(join(s2!.socket, '..'))).toBe(false)
    expect(host.inboundSockets()).toEqual([])
  })

  it('a start the terminal limits refuse removes the socket folder it was given', async () => {
    const { host, extras } = setup()
    for (let i = 1; i <= 4; i++) await host.start('s1', { command: `bun run dev -- --port 300${i}` })
    await expect(host.start('s1', { command: 'bun run dev -- --port 3005' })).rejects.toThrow(taskLimitMessage(4))
    const refusedId = extras.at(-1)!.extra!.inbound!.id
    expect(host.inboundSockets()).toHaveLength(4)
    expect(host.inboundSockets().some(s => s.socket.includes(refusedId))).toBe(false)
    const refusedDir = host.inboundSockets()[0]!.socket.replace(/[0-9a-f]{12}\/in\.sock$/, refusedId)
    expect(existsSync(refusedDir)).toBe(false)
  })
})

describe('the secrets of a dev server', () => {
  it('are shown by name in the output a project page and the agent read; the command gets them without their list', async () => {
    const { host, ptyOf, spawnedEnvs } = setup()
    const started = await host.start('project-p1', { command: 'make serve', env: { DB_PASSWORD: 'northwind-demo-2', REGION: 'eu-north', NEXGILE_SECRET_ENV_NAMES: 'DB_PASSWORD' } })
    expect(spawnedEnvs[0]).toMatchObject({ DB_PASSWORD: 'northwind-demo-2', REGION: 'eu-north' })
    expect('NEXGILE_SECRET_ENV_NAMES' in spawnedEnvs[0]!).toBe(false)
    ptyOf(started.server.id, 'project-p1').print('region eu-north password northwind-demo-2\r\n')
    await new Promise(resolve => setTimeout(resolve, 20))
    expect((await host.output('project-p1', started.server.id))!.text.trimEnd()).toBe('region eu-north password [secret DB_PASSWORD]')
  })
})
