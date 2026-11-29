/**
 * The worker role: runs background jobs in the same binary as the API (PLATFORM_ROLE=worker or api,worker).
 * PLT-02 adds the jobs table and the polling loop; until then the worker only takes part in startup and shutdown.
 */
import type { Lifecycle } from '../lifecycle.ts'
import type { Logger } from '../observability/logger.ts'

export interface WorkerHandle {
  readonly running: boolean
  stop(): Promise<void>
}

export interface WorkerOptions {
  logger: Logger
  lifecycle: Lifecycle
}

export function startWorker({ logger, lifecycle }: WorkerOptions): WorkerHandle {
  let running = true
  logger.info('Worker started', { event: 'worker_started' })
  const handle: WorkerHandle = {
    get running() {
      return running
    },
    async stop() {
      if (!running) return
      running = false
      logger.info('Worker stopped', { event: 'worker_stopped' })
    },
  }
  lifecycle.onShutdown('worker', () => handle.stop())
  return handle
}
