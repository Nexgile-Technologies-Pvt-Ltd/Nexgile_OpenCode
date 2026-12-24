/**
 * Runs the readings, checks and comparisons of API contracts (DSI-1) off the event loop, on worker threads of their
 * own (`worker.ts`, through the checks' `createThreadRunner`). A 2 MB contract takes about 2 seconds to compare; a
 * run longer than {@link CONTRACT_RUN_TIMEOUT_MS} is stopped. Results are kept by the hashes of the texts they were
 * made from, so a contract nobody changed is never read twice.
 */
import type { SpecCheckFinding } from '@nexgile/spec-model/checks'
import type { ContractComparison } from '@nexgile/spec-model/contracts/compare'
import type { ContractPlaces } from '@nexgile/spec-model/contracts/places'
import type { ApiSurface } from '@nexgile/spec-model/contracts/surface'
import { createThreadRunner, ResultCache, type ChecksRunnerOptions, type ThreadRunner } from '../checks/runner.ts'
import type { ContractTask, ContractTaskResult, ContractWorkerRequest } from './worker.ts'

/** One run's longest time. */
export const CONTRACT_RUN_TIMEOUT_MS = 10_000
/** Worker threads. Each takes one run at a time. */
export const CONTRACT_WORKERS = 2
/** Runs that may wait for a thread; more answer 503 at once. */
export const CONTRACT_MAX_QUEUED = 64

export interface ContractRunner {
  run<T extends ContractTask>(task: T): Promise<ContractTaskResult<T>>
  close(): void
}

export function createContractRunner(options: ChecksRunnerOptions = {}): ContractRunner {
  const threads: ThreadRunner<ContractWorkerRequest, unknown> = createThreadRunner({
    timeoutMs: options.timeoutMs ?? CONTRACT_RUN_TIMEOUT_MS,
    maxQueued: options.maxQueued ?? CONTRACT_MAX_QUEUED,
    workers: options.workers ?? CONTRACT_WORKERS,
    createWorker: options.createWorker ?? (() => new Worker(new URL('./worker.ts', import.meta.url).href)),
  })
  return {
    run: <T extends ContractTask>(task: T) => threads.run(task as Omit<ContractWorkerRequest, 'id'>) as Promise<ContractTaskResult<T>>,
    close: threads.close,
  }
}

/** The process's threads and what they found last (the threads start on the first run). */
export interface ContractWork {
  runner: ContractRunner
  /** The files a text refers to, by the text's place and hash. */
  files: ResultCache<string[]>
  findings: ResultCache<{ findings: SpecCheckFinding[]; omitted: number }>
  comparisons: ResultCache<ContractComparison>
  /** Null for a text that cannot be read. */
  surfaces: ResultCache<ApiSurface | null>
  /** Where the parts of a long text begin, by its hash. */
  places: ResultCache<ContractPlaces>
  /** Contracts whose check was stopped or failed, with the time until which it is not tried again. */
  notChecked: ResultCache<number>
}

let shared: ContractWork | null = null

export function contractWork(): ContractWork {
  shared ??= newContractWork()
  return shared
}

export function newContractWork(runner: ContractRunner = createContractRunner()): ContractWork {
  return { runner, files: new ResultCache(1024), findings: new ResultCache(256), comparisons: new ResultCache(64), surfaces: new ResultCache(64), places: new ResultCache(32), notChecked: new ResultCache(256) }
}

/** Stops the process's contract threads (shutdown and tests). */
export function closeSpecsContracts(): void {
  shared?.runner.close()
  shared = null
}
