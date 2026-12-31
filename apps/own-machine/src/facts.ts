/**
 * MCH-9 (#2334): what this machine has and how busy it is. Docker says it of the computer that it runs on, so it is the same when this program runs in a container.
 */
import { readFileSync, statfsSync } from 'node:fs'
import { availableParallelism } from 'node:os'
import { MACHINE_LIMITS, type MachineFacts, type MachineLoad } from '@nexgile/platform-client/schemas/own-machines'
import { z } from 'zod'
import type { DockerExec } from '../../platform-api/src/modules/runners/providers/docker.ts'
import { Problem } from './settings.ts'

const Info = z.object({
  NCPU: z.number().int().min(1),
  MemTotal: z.number().min(1),
  OperatingSystem: z.string().catch('Linux'),
  OSType: z.string(),
  Architecture: z.string(),
  KernelVersion: z.string().catch(''),
  DockerRootDir: z.string(),
  ServerVersion: z.string(),
  SecurityOptions: z.array(z.string()).nullable().transform((v) => v ?? []),
})
export interface DockerInfo {
  processors: number
  memoryMiB: number
  system: string
  architecture: 'x64' | 'arm64'
  kernel: string
  folder: string
  version: string
  hasAppArmor: boolean
  /** Without root, or with other numbers for the users: the disks of workspaces cannot be mounted then. */
  oddUsers: string | null
  hasSeccomp: boolean
}

/** Docker 24 is the oldest whose words this program knows. */
const OLDEST = 24

export async function dockerInfo(exec: DockerExec): Promise<DockerInfo> {
  const r = await exec(['info', '--format', '{{json .}}'], { timeoutMs: 30_000 })
  if (r.code === 127) throw new Problem('The program "docker" is not there. Install Docker Engine: https://docs.docker.com/engine/install/')
  let read: ReturnType<typeof Info.safeParse> | null = null
  try {
    read = Info.safeParse(JSON.parse(r.stdout))
  } catch {
    // it says nothing in JSON when its service is not there
  }
  if (!read?.success || read.data.ServerVersion === '') throw new Problem(`Docker does not answer: ${r.stderr.trim().split('\n').at(-1)?.slice(0, 300) || 'is its service running, and may this program use it?'}`)
  const i = read.data
  const architecture = { x86_64: 'x64', amd64: 'x64', aarch64: 'arm64', arm64: 'arm64' }[i.Architecture] as DockerInfo['architecture'] | undefined
  if (i.OSType !== 'linux' || !architecture) throw new Problem(`Docker on this machine runs containers for ${i.OSType} on ${i.Architecture}. Linux on x86-64 or ARM64 is needed.`)
  if (Number.parseInt(i.ServerVersion) < OLDEST) throw new Problem(`Docker ${i.ServerVersion} is too old. Version ${OLDEST} or later is needed.`)
  const names = i.SecurityOptions.map((o) => /name=([a-z-]+)/.exec(o)?.[1] ?? o)
  return {
    processors: i.NCPU,
    memoryMiB: Math.floor(i.MemTotal / 1024 ** 2),
    system: i.OperatingSystem.replace(/\p{Cc}/gu, ' ').slice(0, 100) || 'Linux',
    architecture,
    kernel: i.KernelVersion,
    folder: i.DockerRootDir,
    version: i.ServerVersion,
    hasAppArmor: names.includes('apparmor'),
    hasSeccomp: names.includes('seccomp'),
    oddUsers: names.find((n) => n === 'rootless' || n === 'userns') ?? null,
  }
}

const GIB = 1024 ** 3
/** The disk with the workspaces. In a container Docker's folder is not to be seen, and our own is: the guide says to put both on one disk. */
export function diskOf(folders: readonly string[]): { totalGiB: number; freeGiB: number; used: number } {
  for (const folder of folders) {
    try {
      const { bsize, blocks, bfree, bavail } = statfsSync(folder)
      // as `df` counts: what only root could still use is neither free nor there
      const usable = blocks - bfree + bavail
      return { totalGiB: Math.floor((blocks * bsize) / GIB), freeGiB: Math.floor((bavail * bsize) / GIB), used: usable > 0 ? Math.ceil(((blocks - bfree) / usable) * 100) : 100 }
    } catch {
      // the next one
    }
  }
  return { totalGiB: 0, freeGiB: 0, used: 100 }
}

/** `nvidia-smi --query-gpu=name,memory.total --format=csv,noheader,nounits`. */
export function cardsFrom(text: string): MachineFacts['graphicsCards'] {
  return text
    .split('\n')
    .map((line) => /^(.+),\s*(\d+)$/.exec(line.trim()))
    .filter((m) => m !== null)
    .slice(0, MACHINE_LIMITS.graphicsCards)
    .map(([, name, memory]) => ({ name: name!.replace(/\p{Cc}/gu, ' ').trim().slice(0, 100), memoryMiB: Number(memory) }))
}

export async function graphicsCards(): Promise<MachineFacts['graphicsCards']> {
  try {
    const asked = Bun.spawn(['nvidia-smi', '--query-gpu=name,memory.total', '--format=csv,noheader,nounits'], { stdin: 'ignore', stdout: 'pipe', stderr: 'ignore', timeout: 10_000 })
    const text = await new Response(asked.stdout).text()
    return (await asked.exited) === 0 ? cardsFrom(text) : []
  } catch {
    return []
  }
}

/** Busy and all time of the processors since the machine started, from /proc/stat. */
export function processorTimes(text: string): { busy: number; all: number } | null {
  const numbers = /^cpu\s+(.+)$/m.exec(text)?.[1]?.trim().split(/\s+/).slice(0, 8).map(Number)
  if (!numbers || numbers.length < 5 || numbers.some(Number.isNaN)) return null
  const all = numbers.reduce((sum, n) => sum + n, 0)
  // waiting for a disk is not busy
  return { busy: all - numbers[3]! - numbers[4]!, all }
}

export function memoryUsed(text: string): number | null {
  const [total, free] = ['MemTotal', 'MemAvailable'].map((name) => Number(new RegExp(`^${name}:\\s+(\\d+)`, 'm').exec(text)?.[1]))
  return total && free !== undefined && !Number.isNaN(free) ? Math.round(((total - free) / total) * 100) : null
}

const percent = (n: number): number => Math.min(100, Math.max(0, Math.round(n)))
const read = (path: string): string => {
  try {
    return readFileSync(path, 'utf8')
  } catch {
    return ''
  }
}

export class Load {
  private before = processorTimes(read('/proc/stat'))
  constructor(private readonly folders: readonly string[]) {}

  now(): MachineLoad {
    const times = processorTimes(read('/proc/stat'))
    const { before } = this
    this.before = times
    const processors = times && before && times.all > before.all ? ((times.busy - before.busy) / (times.all - before.all)) * 100 : (Number(read('/proc/loadavg').split(' ')[0]) / availableParallelism()) * 100
    const disk = diskOf(this.folders)
    return { processors: percent(processors || 0), memory: percent(memoryUsed(read('/proc/meminfo')) ?? 0), disk: percent(disk.used), diskFreeGiB: disk.freeGiB }
  }
}
