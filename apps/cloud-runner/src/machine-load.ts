/**
 * How much of the machine is in use (`machine:load`, MCH-1), for the card of a thread that has a machine of its own.
 *
 * - **Processors**: the time that the container's processes used, over the time since the last look (at least 200 ms).
 * - **Memory**: what the container uses, without the pages of files that the system gives back when it needs the room
 *   (`inactive_file`), as `docker stats` counts it.
 * - **Disk**: what `df` says of the volume, where it is a file system of the size that the workspace was given (Fly.io,
 *   Kubernetes). A Docker volume is a folder on the disk of the host, whose numbers say nothing about the workspace: there
 *   the files are counted, in a process of its own, once a minute at the most.
 *
 * Both versions of cgroups are read: a host with version 1 has a folder for each controller. Where the container has no cgroup of its own (a micro
 * virtual machine), the kernel's own numbers are the machine's.
 */
import { readFileSync, statfsSync } from 'node:fs'
import type { RpcServer } from '@nexgile/server-core/transport'
import { CodedError, RPC_CHANNELS, type MachineLoad } from '@nexgile/shared/protocol'
import type { StatFsLike } from './disk-watch.ts'
import { CGROUP_ROOT, readCgroupNumber } from './telemetry/metrics.ts'

const SAMPLE_MS = 200
/** An older look says nothing about now. */
const SAMPLE_KEPT_MS = 60_000
const COUNTED_EVERY_MS = 60_000
const COUNT_WITHIN_MS = 60_000

export interface MachineLoadOptions {
  dataDir: string
  cgroupRoot?: string
  procRoot?: string
  statfs?: (path: string) => StatFsLike
  /** The bytes of the files below a folder, on its own file system; null when they could not be counted. */
  count?: (dir: string) => Promise<number | null>
  now?: () => number
  sleep?: (ms: number) => Promise<unknown>
}

export interface CpuTime {
  at: number
  /** Milliseconds of processor time. */
  used: number
}

export class MachineLoadReader {
  private last: CpuTime | null = null
  private counted: { at: number; bytes: number | null } | null = null
  private counting = false

  constructor(private readonly o: MachineLoadOptions) {}

  async read(diskMaxBytes: number): Promise<MachineLoad> {
    return { cpus: await this.cpus(), memoryBytes: this.memory(), diskBytes: this.disk(diskMaxBytes) }
  }

  private now(): number {
    return (this.o.now ?? (() => performance.now()))()
  }

  private text(path: string): string | null {
    try {
      return readFileSync(path, 'utf8')
    } catch {
      return null
    }
  }

  /** What the workspace has used until now. */
  cpuTime(): CpuTime | null {
    const root = this.o.cgroupRoot ?? CGROUP_ROOT
    const own = /^usage_usec\s+(\d+)$/m.exec(this.text(`${root}/cpu.stat`) ?? '')
    if (own) return { at: this.now(), used: Number(own[1]) / 1_000 }
    // Version 1, in nanoseconds: after some weeks more than a safe integer, which costs a few of them
    const nanoseconds = /^\d+$/.exec(this.text(`${root}/cpuacct/cpuacct.usage`)?.trim() ?? '')
    if (nanoseconds) return { at: this.now(), used: Number(nanoseconds[0]) / 1_000_000 }
    // user nice system idle iowait irq softirq steal, in hundredths of a second
    const all = /^cpu\s+(.+)$/m.exec(this.text(`${this.o.procRoot ?? '/proc'}/stat`) ?? '')?.[1]?.split(' ').map(Number)
    if (!all || all.length < 8 || all.some(Number.isNaN)) return null
    const [user = 0, nice = 0, system = 0, , , irq = 0, softirq = 0] = all
    return { at: this.now(), used: (user + nice + system + irq + softirq) * 10 }
  }

  private async cpus(): Promise<number | null> {
    let from = this.last
    if (!from || this.now() - from.at > SAMPLE_KEPT_MS || this.now() - from.at < SAMPLE_MS) {
      from = this.cpuTime()
      await (this.o.sleep ?? Bun.sleep)(SAMPLE_MS)
    }
    const to = this.cpuTime()
    this.last = to
    if (!from || !to || to.at <= from.at) return null
    return Math.round((Math.max(0, to.used - from.used) / (to.at - from.at)) * 100) / 100
  }

  private memory(): number | null {
    const root = this.o.cgroupRoot ?? CGROUP_ROOT
    const current = readCgroupNumber(`${root}/memory.current`)
    if (current !== null) {
      const cache = /^inactive_file\s+(\d+)$/m.exec(this.text(`${root}/memory.stat`) ?? '')
      return Math.max(0, current - Number(cache?.[1] ?? 0))
    }
    const usage = readCgroupNumber(`${root}/memory/memory.usage_in_bytes`)
    if (usage !== null) {
      const cache = /^total_inactive_file\s+(\d+)$/m.exec(this.text(`${root}/memory/memory.stat`) ?? '')
      return Math.max(0, usage - Number(cache?.[1] ?? 0))
    }
    const info = this.text(`${this.o.procRoot ?? '/proc'}/meminfo`) ?? ''
    const kib = (name: string) => Number(new RegExp(`^${name}:\\s+(\\d+) kB$`, 'm').exec(info)?.[1] ?? Number.NaN)
    const used = (kib('MemTotal') - kib('MemAvailable')) * 1_024
    return Number.isNaN(used) ? null : Math.max(0, used)
  }

  private disk(maxBytes: number): number | null {
    try {
      const s = (this.o.statfs ?? ((path: string) => statfsSync(path)))(this.o.dataDir)
      if (Number(s.blocks) * Number(s.bsize) <= maxBytes * 1.2) return (Number(s.blocks) - Number(s.bfree)) * Number(s.bsize)
    } catch {
      return null
    }
    if (!this.counting && (!this.counted || this.now() - this.counted.at > COUNTED_EVERY_MS)) void this.count()
    return this.counted?.bytes ?? null
  }

  private async count(): Promise<void> {
    this.counting = true
    try {
      const bytes = await (this.o.count ?? countBytes)(this.o.dataDir)
      this.counted = { at: this.now(), bytes }
    } finally {
      this.counting = false
    }
  }
}

/** `du` ends with an error for a file that went away meanwhile, and still says the sum. */
async function countBytes(dir: string): Promise<number | null> {
  const proc = Bun.spawn(['du', '-sxk', dir], { stdin: 'ignore', stdout: 'pipe', stderr: 'ignore', timeout: COUNT_WITHIN_MS, killSignal: 'SIGKILL' })
  const kib = /^(\d+)\s/.exec(await new Response(proc.stdout).text())
  await proc.exited
  return kib ? Number(kib[1]) * 1_024 : null
}

export function registerMachineLoad(server: RpcServer, load: MachineLoadReader | null): void {
  server.handle(RPC_CHANNELS.machine.LOAD, async (_ctx, raw: unknown): Promise<MachineLoad> => {
    if (!load) throw new CodedError('CAPABILITY_UNAVAILABLE', 'This runner cannot measure its machine.', { reason: 'not_available' })
    const max = (raw as { diskMaxBytes?: unknown } | null)?.diskMaxBytes
    if (typeof max !== 'number' || !Number.isSafeInteger(max) || max <= 0) throw new CodedError('HANDLER_ERROR', 'invalid: The load needs diskMaxBytes.', { reason: 'invalid' })
    return load.read(max)
  })
}
