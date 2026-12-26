/**
 * How much of the machine a graph build may use.
 *
 * Measured with NxGraph 2.13.1 (docs/cloud/code-graph.md, "Memory and time"): on top of 450 MB a build with one worker
 * needs from 0.26 MB per file (a large repository of many small ones) over 0.4 MB (one of larger ones) to 0.9 MB (a small
 * one of large files), more with several workers, and
 * the execution flows add about a third at the end. So the limits follow the memory the machine can give: a small one
 * parses with one worker and leaves the flows out, a repository with more files than MB gets one worker as well
 * (host.cjs), and one that cannot fit is refused before the work starts instead of after minutes of it.
 */
import { availableParallelism, totalmem } from 'node:os'
import { cgroupFreeMb } from '@nexgile/shared/utils/cgroup-memory'

export { cgroupFreeMb, cgroupLimitMb } from '@nexgile/shared/utils/cgroup-memory'

export interface BuildLimits {
  /** The build ends itself above this. */
  maxRssMb: number
  /** V8's heap for the main thread. */
  heapMb: number
  /** A repository with more files is not built. */
  maxFiles: number
  timeoutMs: number
  /** The engine's settings. */
  env: Record<string, string>
}

/** What the engine needs before it holds a single file. */
const ENGINE_BASE_MB = 450
/** What a file is counted at before a build. Low on purpose: a build that needs more watches its own memory and ends itself, and one that is refused never gets a chance. */
const FILE_MB = 0.3
/** What a file needs in most repositories: how much room is made for a build before it starts. */
const USUAL_FILE_MB = 0.4
/** Below this a build is not worth starting. */
export const MIN_BUILD_MB = 700
/** More than this does not make a build faster; a repository that needs more is refused. */
export const MAX_BUILD_MB = 8192
/** The desktop: this share of the computer's memory, so a build never competes with the person's own programs. */
export const DESKTOP_MEMORY_SHARE = 0.35
/** The cloud: what is left free for the agent's own work while a build runs. */
export const RUNNER_RESERVE_MB = 384
/** The cloud: a build that leaves the machine less than this is stopped. */
export const RUNNER_STOP_MB = 160
/** From here on the execution flows are worked out too (the flows a change touches, in `nxgraph_impact`). */
const FLOWS_FROM_MB = 2500
/** From here on more than one worker parses and links. */
const PARALLEL_FROM_MB = 3500

/** The memory that a build of so many files needs in most repositories, in MB. */
export function usualBuildMb(files: number): number {
  return Math.min(MAX_BUILD_MB, Math.max(MIN_BUILD_MB, Math.ceil(ENGINE_BASE_MB + files * USUAL_FILE_MB)))
}

/** The limits of a build that may use `memoryMb`, or null when that is too little for any build. */
export function buildLimits(memoryMb: number, cpus: number): BuildLimits | null {
  if (!Number.isFinite(memoryMb) || memoryMb < MIN_BUILD_MB) return null
  const maxRssMb = Math.min(MAX_BUILD_MB, Math.floor(memoryMb))
  const workers = maxRssMb >= PARALLEL_FROM_MB ? Math.max(1, Math.min(4, Math.floor(cpus / 2))) : 1
  return {
    maxRssMb,
    heapMb: Math.floor(maxRssMb * 0.7),
    maxFiles: Math.floor((maxRssMb - ENGINE_BASE_MB) / FILE_MB),
    timeoutMs: 60 * 60_000,
    env: {
      NXGRAPH_PARSE_WORKERS: String(workers),
      ...(workers > 1 ? { NXGRAPH_RESOLVE_WORKERS: String(workers) } : { NXGRAPH_NO_PARALLEL_RESOLVE: '1' }),
      // The subsystems only feed reports this product does not show
      NXGRAPH_COMMUNITIES: '0',
      ...(maxRssMb >= FLOWS_FROM_MB ? { NXGRAPH_FLOW_WORKER_MAX_MB: String(Math.floor(maxRssMb * 0.4)) } : { NXGRAPH_FLOWS: '0' }),
    },
  }
}

export function desktopLimits(totalMb = totalmem() / 1024 / 1024, cpus = availableParallelism()): BuildLimits | null {
  return buildLimits(totalMb * DESKTOP_MEMORY_SHARE, cpus)
}

/** The runner: what its machine has free now, less a reserve for the agent (a machine without a limit is a developer's). */
export function runnerLimits(freeMb: number | null = cgroupFreeMb(), cpus = availableParallelism()): BuildLimits | null {
  return freeMb === null ? desktopLimits(undefined, cpus) : buildLimits(freeMb - RUNNER_RESERVE_MB, cpus)
}

/** Whether a running build must stop, because the agent's own work is about to run out of memory. */
export function runnerMemoryShort(freeMb: number | null = cgroupFreeMb()): boolean {
  return freeMb !== null && freeMb < RUNNER_STOP_MB
}
