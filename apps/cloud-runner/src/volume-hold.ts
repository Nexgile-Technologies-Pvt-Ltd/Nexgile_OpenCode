/**
 * The workspace stands still for the moment in which its volume is copied for a thread (MCH-1): `machine:hold` and
 * `machine:release`, called by platform-api's `thread-machines` service only (`modules/runners/thread-copies.ts`).
 *
 * **What a hold guarantees.** From the answer to `machine:hold` until `machine:release`, no program of the workspace is in
 * the middle of writing: every process beside the runner's own is stopped (SIGSTOP), so the agents and their commands, the
 * terminals, the dev servers, the language servers and every Git of the runner stand still between two write calls. A copy
 * of the disk at that moment is what the disk would be if all of them had been killed then. Git and databases are built to
 * open that state: Git writes an object or a ref under another name and renames it, and what a stopped Git had locked is an
 * `index.lock` beside a whole index, which the runner of the copy removes (`github/left-locks.ts`); a database plays its
 * journal back. The engine's own databases and chats are written by the runner itself, and are not in a copy at all
 * (`volume-copy.ts`), so they need no hold. For a host that copies blocks instead of files, `sync` also brings everything
 * written so far from memory to the disk: once before the hold, so that it is short, and once in it.
 *
 * **What it cannot do** is last. It ends by itself after `maxMs`, and then says so: the caller throws that copy away. It
 * ends with the runner, and with the container of a runner that is killed. While it holds, the runner answers heartbeats,
 * health checks and clients; what a person asks for waits (`waitsFor`).
 *
 * Processes are stopped from the top of the tree down and go on from the bottom up, so that no shell sees its own child
 * stopped: it would take the terminal back and print `Stopped`. One that somebody stopped before is left as it is.
 */
import { readdirSync, readFileSync, readlinkSync } from 'node:fs'
import type { RequestContext, RpcServer } from '@nexgile/server-core/transport'
import { CodedError, RPC_CHANNELS, type MachineHoldAnswer, type MachineReleaseAnswer } from '@nexgile/shared/protocol'
import { logEvent } from './log.ts'

/** Longer than any copy needs, shorter than a person's patience. */
export const HOLD_MAX_MS = 15_000
/** How long the runner waits for a file that it is writing itself. */
const OWN_WRITES_WITHIN_MS = 500
/** How often a hold looks for processes that the runner started meanwhile. */
const WATCH_MS = 20

interface Process {
  pid: number
  parent: number
  state: string
}

export interface VolumeHoldOptions {
  /** The volume, for `sync`. */
  dataDir: string
  /** The checkouts: a file below it that the runner itself has open for writing is waited for. */
  workspaceRoot: string
  /**
   * Every process of the container is the workspace's (`platform` mode, where the runner has process ids of its own). A
   * runner on a developer's host stops only what it started.
   */
  ownsContainer: boolean
  processes?: () => Process[]
  signal?: (pid: number, signal: 'SIGSTOP' | 'SIGCONT') => void
  sync?: (dir: string) => Promise<void>
  now?: () => number
  self?: number
}

interface Held {
  id: string
  at: number
  stopped: number[]
  seen: Set<number>
  timer: ReturnType<typeof setTimeout>
  watch: ReturnType<typeof setInterval>
}

export class VolumeHold {
  private held: Held | null = null
  private readonly ended = new Map<string, MachineReleaseAnswer>()
  private starting = false
  private waiting: Array<() => void> = []
  private readonly syncing = new Set<number>()

  constructor(private readonly o: VolumeHoldOptions) {}

  /** What a person asks for while the workspace stands still waits until it goes on (`ChannelGuardOptions.waitsFor`). */
  waitsFor(ctx: RequestContext): Promise<void> | null {
    return this.held && ctx.principal?.kind === 'person' ? new Promise(resolve => { this.waiting.push(resolve) }) : null
  }

  async hold(id: string, maxMs: number, sync: boolean): Promise<MachineHoldAnswer> {
    if (this.held?.id === id) return { stopped: this.held.stopped.length }
    if (this.held || this.starting) throw new CodedError('HANDLER_ERROR', 'held: The workspace is held for another copy.', { reason: 'held' })
    this.starting = true
    try {
      if (sync) await this.sync()
      const held: Held = {
        id,
        at: this.now(),
        stopped: [],
        seen: new Set(),
        timer: setTimeout(() => this.end(true), Math.min(maxMs, HOLD_MAX_MS)),
        watch: setInterval(() => { this.stopAll(held, 1) }, WATCH_MS),
      }
      this.held = held
      if (!this.stopAll(held, 20)) throw new CodedError('HANDLER_ERROR', 'busy: The programs of the workspace start others faster than they can be stopped.', { reason: 'busy' })
      await this.ownWrites()
      if (sync) await this.sync()
      if (this.held !== held) throw new CodedError('HANDLER_ERROR', 'too_slow: The disk took longer than the workspace may stand still.', { reason: 'too_slow' })
      return { stopped: held.stopped.length }
    } catch (error) {
      if (this.held?.id === id) this.end(false)
      throw error
    } finally {
      this.starting = false
    }
  }

  /** Lets go. Answers how long the workspace stood still, and whether it went on by itself before. */
  release(id: string): MachineReleaseAnswer {
    if (this.held?.id === id) return this.end(false)
    return this.ended.get(id) ?? { heldMs: 0, isExpired: true }
  }

  /** The runner stops: nothing may stay stopped, a stopped process does not see its SIGTERM. */
  close(): void {
    if (this.held) this.end(true)
  }

  private now(): number {
    return (this.o.now ?? (() => performance.now()))()
  }

  private end(isExpired: boolean): MachineReleaseAnswer {
    const held = this.held as Held
    clearTimeout(held.timer)
    clearInterval(held.watch)
    for (const pid of held.stopped.toReversed()) this.send(pid, 'SIGCONT')
    this.held = null
    const answer = { heldMs: Math.round(this.now() - held.at), isExpired }
    this.ended.set(held.id, answer)
    if (this.ended.size > 20) this.ended.delete(this.ended.keys().next().value as string)
    for (const go of this.waiting.splice(0)) go()
    logEvent('volume.hold', { result: isExpired ? 'expired' : 'released', heldMs: answer.heldMs, stopped: held.stopped.length }, isExpired ? 'warn' : 'info')
    return answer
  }

  private send(pid: number, signal: 'SIGSTOP' | 'SIGCONT'): boolean {
    try {
      ;(this.o.signal ?? ((at, name) => { process.kill(at, name) }))(pid, signal)
      return true
    } catch {
      return false // it ended
    }
  }

  /**
   * Stops every process of the workspace, and those that one started before it was stopped, until none is new. What the
   * runner itself starts during the hold is stopped too (`watch`). Its Git calls begin nothing at all: they ask the Git
   * sandbox's own process (`git-sandbox/`), which stands still.
   */
  private stopAll(held: Held, rounds: number): boolean {
    for (let round = 0; round < rounds; round++) {
      const all = (this.o.processes ?? readProcesses)()
      let isNew = false
      for (const { pid, state } of this.workspaceProcesses(all)) {
        if (held.seen.has(pid) || this.syncing.has(pid)) continue
        held.seen.add(pid)
        isNew = true
        // T: stopped before, by a person's Ctrl+Z; t: by a debugger; Z, X: ended
        if (/^[TtZX]$/.test(state)) continue
        if (this.send(pid, 'SIGSTOP')) held.stopped.push(pid)
      }
      if (!isNew) return true
    }
    return false
  }

  /** What belongs to the workspace, parents before their children. */
  private workspaceProcesses(all: Process[]): Process[] {
    const self = this.o.self ?? process.pid
    const parentOf = new Map(all.map(one => [one.pid, one.parent]))
    const ancestors = (pid: number): number[] => {
      const out: number[] = []
      for (let at = parentOf.get(pid); at && !out.includes(at); at = parentOf.get(at)) out.push(at)
      return out
    }
    const spared = new Set([1, self, ...ancestors(self)])
    return all
      .filter(one => !spared.has(one.pid))
      .map(one => ({ one, above: ancestors(one.pid) }))
      .filter(({ above }) => this.o.ownsContainer || above.includes(self))
      .sort((a, b) => a.above.length - b.above.length)
      .map(({ one }) => one)
  }

  /** The runner's own open files: a save that is half done is let to its end. */
  private async ownWrites(): Promise<void> {
    if (process.platform !== 'linux') return
    for (const until = this.now() + OWN_WRITES_WITHIN_MS; this.now() < until; await new Promise(resolve => setTimeout(resolve, 5))) {
      if (!writesBelow(this.o.workspaceRoot)) return
    }
  }

  /** `sync` of coreutils on the volume's file system, a process of its own: the call blocks for as long as the disk needs. */
  private async sync(): Promise<void> {
    if (this.o.sync) return this.o.sync(this.o.dataDir)
    const proc = Bun.spawn(['sync', '-f', this.o.dataDir], { stdin: 'ignore', stdout: 'ignore', stderr: 'ignore' })
    this.syncing.add(proc.pid)
    const code = await proc.exited
    this.syncing.delete(proc.pid)
    if (code !== 0) throw new CodedError('HANDLER_ERROR', 'sync_failed: The disk could not be written.', { reason: 'sync_failed' })
  }
}

function writesBelow(folder: string): boolean {
  let fds: string[]
  try {
    fds = readdirSync('/proc/self/fd')
  } catch {
    return false
  }
  return fds.some((fd) => {
    try {
      if (!readlinkSync(`/proc/self/fd/${fd}`).startsWith(`${folder}/`)) return false
      const flags = Number.parseInt(/^flags:\s*([0-7]+)/m.exec(readFileSync(`/proc/self/fdinfo/${fd}`, 'utf8'))?.[1] ?? '0', 8)
      return (flags & 3) !== 0
    } catch {
      return false
    }
  })
}

function readProcesses(): Process[] {
  const out: Process[] = []
  for (const name of readdirSync('/proc')) {
    if (!/^\d+$/.test(name)) continue
    try {
      const stat = readFileSync(`/proc/${name}/stat`, 'utf8')
      // The name of the program is in brackets and may hold any character
      const [state = '', parent = '0'] = stat.slice(stat.lastIndexOf(')') + 2).split(' ')
      out.push({ pid: Number(name), parent: Number(parent), state })
    } catch {
      // It ended
    }
  }
  return out
}

const ID = /^[a-z0-9-]{8,64}$/

export function registerMachineHandlers(server: RpcServer, hold: VolumeHold | null): void {
  const machine = (): VolumeHold => {
    if (!hold) throw new CodedError('CAPABILITY_UNAVAILABLE', 'This runner cannot hold its workspace.', { reason: 'not_available' })
    return hold
  }
  const idOf = (raw: unknown): string => {
    if (typeof raw === 'string' && ID.test(raw)) return raw
    throw new CodedError('HANDLER_ERROR', 'invalid: The hold needs an id.', { reason: 'invalid' })
  }
  server.handle(RPC_CHANNELS.machine.HOLD, async (_ctx, raw: unknown): Promise<MachineHoldAnswer> => {
    const { id, maxMs, sync } = (raw ?? {}) as Record<string, unknown>
    if (typeof maxMs !== 'number' || !Number.isInteger(maxMs) || maxMs < 100 || typeof sync !== 'boolean') throw new CodedError('HANDLER_ERROR', 'invalid: The hold needs maxMs and sync.', { reason: 'invalid' })
    return machine().hold(idOf(id), maxMs, sync)
  })
  server.handle(RPC_CHANNELS.machine.RELEASE, async (_ctx, raw: unknown): Promise<MachineReleaseAnswer> => machine().release(idOf((raw as { id?: unknown } | null)?.id)))
}
