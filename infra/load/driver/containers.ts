/**
 * What the runner containers and the stack's own containers use during a local run (OPS-08 step 5's "runners per
 * host" and step 6's cost per active runner-hour on the local stack): `docker stats` sampled every few seconds for the
 * containers labelled `nexgile.workspace=<id>` (the Docker provider labels each runner, PLT-07) and for the stack's
 * PostgreSQL. In staging the same figures come from OPS-11's hosts through OPS-04's store.
 */
import { spawn, spawnSync } from 'node:child_process'
import { Samples } from './stats.ts'

/** `141.6MiB / 15.71GiB` → bytes of the first part; null when it cannot be read. */
export function parseMemUsage(text: string): number | null {
  const m = /^\s*([\d.]+)\s*([KMGT]?i?B)\b/i.exec(text)
  if (!m) return null
  const units: Record<string, number> = { b: 1, kb: 1e3, kib: 2 ** 10, mb: 1e6, mib: 2 ** 20, gb: 1e9, gib: 2 ** 30, tb: 1e12, tib: 2 ** 40 }
  const unit = units[m[2]!.toLowerCase()]
  return unit === undefined ? null : Math.round(Number(m[1]) * unit)
}

/** `4.74%` → 0.0474 cores (docker's CPU percentage is of one core). */
export function parseCpuPerc(text: string): number | null {
  const m = /^\s*([\d.]+)%\s*$/.exec(text)
  return m ? Number(m[1]) / 100 : null
}

export interface ContainerStat {
  name: string
  memoryBytes: number
  cpuCores: number
}

/** One `docker stats --no-stream` of `names` (container names or ids); empty when Docker cannot say. */
export async function statsOnce(names: readonly string[]): Promise<ContainerStat[]> {
  if (names.length === 0) return []
  return new Promise((resolve) => {
    const child = spawn('docker', ['stats', '--no-stream', '--format', '{{json .}}', ...names], { stdio: ['ignore', 'pipe', 'ignore'] })
    let out = ''
    const timer = setTimeout(() => child.kill('SIGKILL'), 30_000)
    child.stdout.on('data', (b: Buffer) => (out += b.toString()))
    child.on('close', () => {
      clearTimeout(timer)
      const stats: ContainerStat[] = []
      for (const line of out.split('\n').filter(Boolean)) {
        try {
          const j = JSON.parse(line) as { Name: string; MemUsage: string; CPUPerc: string }
          const memoryBytes = parseMemUsage(j.MemUsage)
          const cpuCores = parseCpuPerc(j.CPUPerc)
          if (memoryBytes !== null && cpuCores !== null) stats.push({ name: j.Name, memoryBytes, cpuCores })
        } catch {
          /* a line docker cut short */
        }
      }
      resolve(stats)
    })
    child.on('error', () => resolve([]))
  })
}

/**
 * `docker top <container> -eo pid,rss` → the sum of the container's processes' resident memory, in bytes: the same
 * measure as platform-api's `process_resident_memory_bytes`, for every process of a runner (the runner, the agent, the
 * git host, commands). `docker stats` also counts the page cache the container's file reads leave behind, which the
 * kernel takes back under pressure; a soak's growth is about memory the processes hold. Null when it cannot be read.
 */
export function parseTopRss(text: string): number | null {
  const lines = text.split('\n').filter((l) => l.trim())
  const header = lines.shift()?.trim().split(/\s+/).map((h) => h.toUpperCase())
  const col = header?.indexOf('RSS') ?? -1
  if (col < 0) return null
  let kib = 0
  for (const line of lines) {
    const v = Number(line.trim().split(/\s+/)[col])
    if (!Number.isFinite(v)) return null
    kib += v
  }
  return lines.length ? kib * 1024 : null
}

/** The resident memory of each container's processes (`parseTopRss`); containers Docker cannot read are left out. */
export async function processRssOnce(names: readonly string[]): Promise<Array<{ name: string; rssBytes: number }>> {
  const out: Array<{ name: string; rssBytes: number }> = []
  for (const name of names) {
    const top = spawnSync('docker', ['top', name, '-eo', 'pid,rss'], { encoding: 'utf8', timeout: 15_000 })
    const rssBytes = top.status === 0 ? parseTopRss(top.stdout) : null
    if (rssBytes !== null) out.push({ name, rssBytes })
  }
  return out
}

/** The running containers of the given workspaces (the Docker provider's `nexgile.workspace` label). */
export function runnerContainers(workspaceIds: readonly string[]): string[] {
  const out: string[] = []
  for (const id of workspaceIds) {
    const ps = spawnSync('docker', ['ps', '-q', '--filter', `label=nexgile.workspace=${id}`], { encoding: 'utf8', timeout: 15_000 })
    if (ps.status === 0) out.push(...ps.stdout.split('\n').filter(Boolean))
  }
  return out
}

export interface UsageSummary {
  samples: number
  /** Per runner: memory p50 and p95 and max (MiB), CPU p50 and p95 (cores), over every runner and sample. */
  memoryMiB: { p50: number; p95: number; max: number }
  cpuCores: { p50: number; p95: number; max: number }
  /** All the runners together: the largest memory (MiB) and CPU (cores) of one sample. */
  totalMemoryMiBMax: number
  totalCpuCoresMax: number
}

/**
 * Samples the runner containers of `workspaceIds` every `everyMs` until `stop()` is called, then summarises. The
 * containers are looked up again every minute (a runner restarted by a wake has a new container).
 */
export function sampleRunners(workspaceIds: readonly string[], everyMs = 10_000): { stop(): Promise<UsageSummary | null> } {
  const memory = new Samples()
  const cpu = new Samples()
  let totalMem = 0
  let totalCpu = 0
  let samples = 0
  let names = runnerContainers(workspaceIds)
  let lookedUp = Date.now()
  let stopped = false
  const loop = (async () => {
    while (!stopped) {
      if (Date.now() - lookedUp > 60_000) {
        names = runnerContainers(workspaceIds)
        lookedUp = Date.now()
      }
      const stats = await statsOnce(names)
      if (stats.length > 0) {
        samples++
        let m = 0
        let c = 0
        for (const s of stats) {
          memory.add(s.memoryBytes / 2 ** 20)
          cpu.add(s.cpuCores)
          m += s.memoryBytes
          c += s.cpuCores
        }
        totalMem = Math.max(totalMem, m / 2 ** 20)
        totalCpu = Math.max(totalCpu, c)
      }
      for (let waited = 0; waited < everyMs && !stopped; waited += 250) await Bun.sleep(250)
    }
  })()
  return {
    async stop() {
      stopped = true
      await loop
      if (samples === 0) return null
      const ms = memory.summary()
      const cs = cpu.summary()
      const r = (n: number) => Math.round(n * 100) / 100
      return {
        samples,
        memoryMiB: { p50: r(ms.p50), p95: r(ms.p95), max: r(ms.max) },
        cpuCores: { p50: r(cs.p50), p95: r(cs.p95), max: r(cs.max) },
        totalMemoryMiBMax: r(totalMem),
        totalCpuCoresMax: r(totalCpu),
      }
    },
  }
}
