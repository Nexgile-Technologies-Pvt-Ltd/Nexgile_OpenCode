/**
 * MCH-1: the workspace stands still while its volume is copied (`volume-hold.ts`): which processes, in which order, for how
 * long at most, and that every one goes on. With a made-up list of processes, and with real ones on Linux.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdtempSync, openSync, closeSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { HandlerFn, RequestContext, RpcServer } from '@nexgile/server-core/transport'
import { setLogWriters } from '../log.ts'
import { HOLD_MAX_MS, registerMachineHandlers, VolumeHold, type VolumeHoldOptions } from '../volume-hold.ts'

const HOLD = 'hold-0001'
const dir = mkdtempSync(join(tmpdir(), 'runner-hold-'))
let hold: VolumeHold | null = null
let lines: string[]
let restore: () => void
beforeEach(() => {
  lines = []
  restore = setLogWriters({ info: l => lines.push(l), warn: l => lines.push(l), error: l => lines.push(l) })
})
afterEach(() => {
  restore()
  hold?.close()
  hold = null
})
process.on('exit', () => rmSync(dir, { recursive: true, force: true }))

/** pid 1 is the container's init, 10 the runner, below it an agent with a shell, and 40 a process that lost its parent. */
const TREE = [
  { pid: 1, parent: 0, state: 'S' },
  { pid: 10, parent: 1, state: 'S' },
  { pid: 32, parent: 31, state: 'R' },
  { pid: 31, parent: 30, state: 'S' },
  { pid: 30, parent: 10, state: 'S' },
  { pid: 40, parent: 1, state: 'S' },
]

function made(extra: Partial<VolumeHoldOptions> = {}) {
  const signals: string[] = []
  hold = new VolumeHold({
    dataDir: dir,
    workspaceRoot: dir,
    ownsContainer: true,
    self: 10,
    processes: () => TREE,
    signal: (pid, signal) => { signals.push(`${signal === 'SIGSTOP' ? 'stop' : 'go'} ${pid}`) },
    ...extra,
  })
  return { hold, signals }
}

const person = { principal: { kind: 'person' } } as RequestContext
const reasonOf = (promise: Promise<unknown>) => promise.then(() => null, (error: { data?: { reason?: string }; reason?: string }) => error)

describe('which processes', () => {
  it('stops all but itself and the init, parents first, and lets them go on children first', async () => {
    const { hold, signals } = made()
    expect(await hold.hold(HOLD, 5_000, false)).toEqual({ stopped: 4 })
    expect(signals.filter(s => s !== 'stop 40')).toEqual(['stop 30', 'stop 31', 'stop 32'])
    expect(signals).toContain('stop 40')
    signals.length = 0
    expect(hold.release(HOLD)).toMatchObject({ isExpired: false })
    expect(signals.filter(s => s !== 'go 40')).toEqual(['go 32', 'go 31', 'go 30'])
  })

  it('on a developer\'s host it stops only what the runner started', async () => {
    const { hold, signals } = made({ ownsContainer: false })
    await hold.hold(HOLD, 5_000, false)
    expect(signals).toEqual(['stop 30', 'stop 31', 'stop 32'])
  })

  it('one that a person had stopped before stays stopped', async () => {
    const { hold, signals } = made({ processes: () => TREE.map(one => (one.pid === 31 ? { ...one, state: 'T' } : one)) })
    await hold.hold(HOLD, 5_000, false)
    hold.release(HOLD)
    expect(signals.filter(s => s.endsWith(' 31'))).toEqual([])
  })

  it('stops what was started before its parent stopped, and what comes later', async () => {
    let list = TREE
    const { hold, signals } = made({
      processes: () => list,
      signal: (pid, signal) => {
        signals.push(`${signal === 'SIGSTOP' ? 'stop' : 'go'} ${pid}`)
        if (pid === 32 && signal === 'SIGSTOP') list = [...TREE, { pid: 33, parent: 32, state: 'R' }]
      },
    })
    expect((await hold.hold(HOLD, 5_000, false)).stopped).toBe(5)
    list = [...list, { pid: 50, parent: 10, state: 'R' }]
    await Bun.sleep(80)
    expect(signals).toContain('stop 50')
    hold.release(HOLD)
    expect(signals).toContain('go 33')
    expect(signals).toContain('go 50')
  })

  it('a workspace that starts programs without end is refused as busy, and everything goes on', async () => {
    let next = 100
    const { hold, signals } = made({ processes: () => [...TREE, { pid: next++, parent: 1, state: 'R' }] })
    expect(await reasonOf(hold.hold(HOLD, 5_000, false))).toMatchObject({ message: expect.stringContaining('busy') })
    expect(signals.filter(s => s.startsWith('go'))).toHaveLength(signals.filter(s => s.startsWith('stop')).length)
    // And another hold is possible
    expect(hold.waitsFor(person)).toBeNull()
  })

  it('a process that ends in between is no error', async () => {
    const { hold } = made({ signal: (pid) => { if (pid === 31) throw new Error('ESRCH') } })
    expect(await hold.hold(HOLD, 5_000, false)).toEqual({ stopped: 3 })
    hold.release(HOLD)
  })
})

describe('how long', () => {
  it('ends by itself, says so, and says it again', async () => {
    const { hold, signals } = made()
    await hold.hold(HOLD, 100, false)
    await Bun.sleep(150)
    expect(signals.filter(s => s.startsWith('go'))).toHaveLength(4)
    const first = hold.release(HOLD)
    expect(first.isExpired).toBe(true)
    expect(first.heldMs).toBeGreaterThanOrEqual(95)
    expect(hold.release(HOLD)).toEqual(first)
    expect(lines.filter(l => l.includes('volume.hold'))).toHaveLength(1)
    expect(lines[0]).toContain('expired')
  })

  it('a hold that nobody made is over', () => {
    expect(made().hold.release('hold-9999')).toEqual({ heldMs: 0, isExpired: true })
  })

  it('the same id again is the same hold, another id is refused', async () => {
    const { hold, signals } = made()
    await hold.hold(HOLD, 5_000, false)
    const before = signals.length
    expect(await hold.hold(HOLD, 5_000, false)).toEqual({ stopped: 4 })
    expect(signals).toHaveLength(before)
    expect(await reasonOf(hold.hold('hold-0002', 5_000, false))).toMatchObject({ message: expect.stringContaining('held') })
    // The refused one did not end the first
    expect(hold.release(HOLD).isExpired).toBe(false)
  })

  it('brings the disk up to date before and in the hold, and a disk that is too slow is refused', async () => {
    const seen: string[] = []
    const { hold, signals } = made({ sync: async () => { seen.push(signals.length ? 'held' : 'free') } })
    await hold.hold(HOLD, 5_000, true)
    expect(seen).toEqual(['free', 'held'])
    hold.release(HOLD)
    const slow = made({ sync: () => Bun.sleep(200) })
    expect(await reasonOf(slow.hold.hold(HOLD, 100, true))).toMatchObject({ message: expect.stringContaining('too_slow') })
    expect(slow.signals.filter(s => s.startsWith('go'))).toHaveLength(4)
  })

  it('a disk that cannot be written is refused, and everything goes on', async () => {
    let calls = 0
    const { hold, signals } = made({ sync: async () => { if (++calls === 2) throw new Error('EIO') } })
    expect(await reasonOf(hold.hold(HOLD, 5_000, true))).toMatchObject({ message: 'EIO' })
    expect(signals.filter(s => s.startsWith('go'))).toHaveLength(4)
  })

  it('the end of the runner lets go', async () => {
    const { hold, signals } = made()
    await hold.hold(HOLD, 5_000, false)
    hold.close()
    hold.close()
    expect(signals.filter(s => s.startsWith('go'))).toHaveLength(4)
  })
})

describe('what a person asks for', () => {
  it('waits for the end of the hold; the platform and the health checks do not', async () => {
    const { hold } = made()
    expect(hold.waitsFor(person)).toBeNull()
    await hold.hold(HOLD, 5_000, false)
    let isDone = false
    const waits = hold.waitsFor(person)!.then(() => { isDone = true })
    expect(hold.waitsFor({ principal: { kind: 'platform' } } as RequestContext)).toBeNull()
    expect(hold.waitsFor({} as RequestContext)).toBeNull()
    await Bun.sleep(10)
    expect(isDone).toBe(false)
    hold.release(HOLD)
    await waits
    expect(isDone).toBe(true)
  })
})

describe('the two channels', () => {
  const server = (volumeHold: VolumeHold | null) => {
    const handlers = new Map<string, HandlerFn>()
    registerMachineHandlers({ handle: (channel: string, fn: HandlerFn) => { handlers.set(channel, fn) } } as unknown as RpcServer, volumeHold)
    return (channel: string, body: unknown) => Promise.resolve(handlers.get(channel)!({} as RequestContext, body))
  }

  it('take a well formed request only', async () => {
    const { hold, signals } = made()
    const call = server(hold)
    for (const body of [null, undefined, 'x', {}, { id: HOLD }, { id: HOLD, maxMs: 1.5, sync: false }, { id: HOLD, maxMs: 50, sync: false }, { id: HOLD, maxMs: 1_000 }, { id: '../../x', maxMs: 1_000, sync: false }, { id: 'a'.repeat(65), maxMs: 1_000, sync: false }]) {
      expect(await reasonOf(call('machine:hold', body))).toMatchObject({ message: expect.stringContaining('invalid') })
    }
    expect(signals).toEqual([])
    expect(await reasonOf(call('machine:release', { id: 5 }))).toMatchObject({ message: expect.stringContaining('invalid') })
    expect(await call('machine:hold', { id: HOLD, maxMs: 1_000, sync: false })).toEqual({ stopped: 4 })
    expect(await call('machine:release', { id: HOLD })).toMatchObject({ isExpired: false })
  })

  it('no request makes a hold longer than the most', async () => {
    const real = globalThis.setTimeout
    const asked: number[] = []
    globalThis.setTimeout = ((fn: () => void, ms: number) => { asked.push(ms); return real(fn, ms) }) as typeof setTimeout
    try {
      await made().hold.hold(HOLD, 9_999_999, false)
    } finally {
      globalThis.setTimeout = real
    }
    expect(Math.max(...asked)).toBe(HOLD_MAX_MS)
  })

  it('a runner without it answers so', async () => {
    expect(await reasonOf(server(null)('machine:hold', { id: HOLD, maxMs: 1_000, sync: false }))).toMatchObject({ code: 'CAPABILITY_UNAVAILABLE' })
  })
})

describe.skipIf(process.platform !== 'linux')('with real processes', () => {
  it('a program that writes stands still, its children too, and all go on', async () => {
    const file = join(dir, 'counter')
    writeFileSync(file, '')
    const child = Bun.spawn(['bash', '-c', `( while :; do echo x >> ${file}; sleep 0.002; done ) & while :; do echo y >> ${file}; sleep 0.002; done`])
    try {
      while (statSync(file).size < 40) await Bun.sleep(5)
      hold = new VolumeHold({ dataDir: dir, workspaceRoot: join(dir, 'none'), ownsContainer: false })
      const { stopped } = await hold.hold(HOLD, 5_000, true)
      expect(stopped).toBeGreaterThanOrEqual(2)
      const size = statSync(file).size
      await Bun.sleep(150)
      expect(statSync(file).size).toBe(size)
      expect(readFileSync(`/proc/${child.pid}/stat`, 'utf8')).toContain(' T ')
      expect(hold.release(HOLD).isExpired).toBe(false)
      for (const until = Date.now() + 2_000; statSync(file).size <= size + 20 && Date.now() < until;) await Bun.sleep(5)
      expect(statSync(file).size).toBeGreaterThan(size + 20)
    } finally {
      Bun.spawnSync(['pkill', '-KILL', '-P', String(child.pid)])
      child.kill('SIGKILL')
    }
  })

  it('waits for a file that the runner itself is writing', async () => {
    const fd = openSync(join(dir, 'half-done'), 'w')
    const { hold } = made()
    const started = performance.now()
    setTimeout(() => closeSync(fd), 60)
    await hold.hold(HOLD, 5_000, false)
    expect(performance.now() - started).toBeGreaterThanOrEqual(50)
    expect(performance.now() - started).toBeLessThan(450)
    hold.release(HOLD)
  })
})
