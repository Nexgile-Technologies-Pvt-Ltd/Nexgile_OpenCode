/**
 * The processes in which Studio works with whole packages (#1661): the check of a release, what is different between two versions, what the
 * assistant proposes, the tests, and two very large changes that are joined. How much memory a package needs is a matter of whoever wrote it,
 * and the service that all organisations use has 2 GB. Any other save has threads of its own (`index.ts`), so it never waits for one of these.
 */
import { createThreadRunner, type RunnerWorker, type ThreadRunner } from '../../specs/checks/runner.ts'
import type { ReleaseTask } from '../releases/tasks.ts'
import type { TestsTask } from '../tests/tasks.ts'
import { hasPlace } from './places.ts'
import { OwnProcess } from './process.ts'
import type { ReadingTask } from './tasks.ts'

export type PackageTask = ({ of: 'reading' } & ReadingTask) | ({ of: 'releases' } & ReleaseTask) | ({ of: 'tests' } & TestsTask)

/** 10,000 rows with letters take about five seconds, and the check of a package of 20 MB about as long as reading it. */
export const TIMEOUT_MS = 25_000
/** More than one organisation has places (`places.ts`), so that none of them can keep the others waiting. */
const AT_ONCE = 6
const MAX_QUEUED = 64
/**
 * What a Runtime gives the same work (`agent-runtime/src/releases/check-archive.ts`). It needs 60 to 100 MB less for it, because it gets the
 * package as one small file: so it can install what was released here.
 */
const CHECK_MEMORY = 1024 * 1024 * 1024
/** For what reads more than one version of a package. */
const VERSIONS_MEMORY = 1.5 * CHECK_MEMORY

export interface PoolOptions {
  timeoutMs?: number
  createWorker?: () => RunnerWorker
}

export type PackageProcesses = ThreadRunner<PackageTask & { id: number }, unknown>

export const mostMemoryOf = ({ task }: Pick<PackageTask, 'task'>): number => (task === 'compare' || task === 'join' ? VERSIONS_MEMORY : CHECK_MEMORY)

export function createPackageProcesses({ timeoutMs = TIMEOUT_MS, createWorker }: PoolOptions = {}): PackageProcesses {
  return createThreadRunner({
    timeoutMs,
    maxQueued: MAX_QUEUED,
    workers: AT_ONCE,
    createWorker: createWorker ?? (() => new OwnProcess({ child: new URL('./child.ts', import.meta.url), mostMemory: (request) => mostMemoryOf(request as PackageTask) })),
    mayHoldConnection: hasPlace,
  })
}

let shared: PackageProcesses | null = null

/** Those of this program. They start with the first task. */
export const packageProcesses = (): PackageProcesses => (shared ??= createPackageProcesses())

/** Stops them (shutdown and tests). */
export function closePackageProcesses(): void {
  shared?.close()
  shared = null
}
