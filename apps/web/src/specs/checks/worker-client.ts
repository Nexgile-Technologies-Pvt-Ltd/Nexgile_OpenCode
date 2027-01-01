/**
 * The page's side of the checks worker (SPC-08 step 5). One run at a time, the newest wins: a run asked for while
 * another is working waits, and a later ask replaces it (the earlier answers `null`). A run that throws, a worker that
 * cannot start or fails, and a run longer than {@link CHECKS_RUN_LIMIT_MS} end the worker: the client is then
 * `broken` (the Checks tab shows "Checks unavailable" with Retry) until `restart()` (Retry) or, by itself, at most once
 * a minute ({@link CHECKS_RESTART_EVERY_MS}) when a run is asked for. Typing never waits on any of this.
 */
import type { SpecCheckFile, SpecChecksOptions, SpecChecksResult } from '@nexgile/spec-model/checks'

/** One run's longest time in the browser (Proposed in the issue: 5 s). */
export const CHECKS_RUN_LIMIT_MS = 5000
/** A broken worker is started again by itself at most this often. */
export const CHECKS_RESTART_EVERY_MS = 60_000

export interface ChecksRequest {
  id: number
  files: SpecCheckFile[]
  options: Omit<SpecChecksOptions, 'secrets' | 'compareMeanings'>
  /** Development and test builds: make the run throw (AC15). */
  fault?: 'throw'
}

export type ChecksReply = { id: number; ok: true; result: SpecChecksResult } | { id: number; ok: false; error: string }

/** A worker as the client uses it (a test passes its own). */
export interface ChecksWorkerLike {
  onmessage: ((event: { data: ChecksReply }) => void) | null
  onerror: ((event: unknown) => void) | null
  postMessage(message: ChecksRequest): void
  terminate(): void
}

/** Why the checks are unavailable: the run threw, the worker could not start or failed, or a run took too long. */
export type ChecksFailureReason = 'threw' | 'start' | 'timeout'

export class ChecksFailed extends Error {
  constructor(readonly reason: ChecksFailureReason | 'broken', readonly errorName?: string) {
    super(`The checks are unavailable (${reason}).`)
    this.name = 'ChecksFailed'
  }

  /** What the editor's report names (`report.ts` reports a lower-case `code` instead of the error's name). */
  get code(): string {
    return this.reason
  }
}

export interface ChecksClientOptions {
  createWorker?: () => ChecksWorkerLike | null
  limitMs?: number
  restartEveryMs?: number
  now?: () => number
  /** Development and test builds: whether runs should throw (the page's `window.__specChecksFault`). */
  fault?: () => boolean
}

interface Ask {
  files: SpecCheckFile[]
  options: Omit<SpecChecksOptions, 'secrets' | 'compareMeanings'>
  resolve: (result: SpecChecksResult | null) => void
  reject: (error: Error) => void
}

/** The checks worker of the build (`checks-worker.ts`), or null where a page has no workers. */
export function browserChecksWorker(): ChecksWorkerLike | null {
  if (typeof Worker === 'undefined') return null
  return new Worker(new URL('./checks-worker.ts', import.meta.url), { type: 'module', name: 'spec-checks' }) as unknown as ChecksWorkerLike
}

export interface ChecksClient {
  run(files: SpecCheckFile[], options?: Omit<SpecChecksOptions, 'secrets' | 'compareMeanings'>): Promise<SpecChecksResult | null>
  /** Retry: a new worker, now. */
  restart(): void
  readonly broken: ChecksFailureReason | null
  dispose(): void
}

export function createChecksClient(options: ChecksClientOptions = {}): ChecksClient {
  const createWorker = options.createWorker ?? browserChecksWorker
  const limitMs = options.limitMs ?? CHECKS_RUN_LIMIT_MS
  const restartEveryMs = options.restartEveryMs ?? CHECKS_RESTART_EVERY_MS
  const now = options.now ?? (() => Date.now())
  let worker: ChecksWorkerLike | null = null
  let broken: ChecksFailureReason | null = null
  let startedAt = Number.NEGATIVE_INFINITY
  let nextId = 1
  let running: (Ask & { id: number; timer: ReturnType<typeof setTimeout> }) | null = null
  let waiting: Ask | null = null
  let disposed = false

  const stopWorker = () => {
    if (worker) {
      worker.onmessage = null
      worker.onerror = null
      worker.terminate()
    }
    worker = null
  }

  const fail = (reason: ChecksFailureReason, errorName?: string) => {
    stopWorker()
    broken = reason
    const error = new ChecksFailed(reason, errorName)
    if (running) {
      clearTimeout(running.timer)
      running.reject(error)
      running = null
    }
    if (waiting) {
      waiting.reject(error)
      waiting = null
    }
  }

  const start = (): ChecksWorkerLike | null => {
    startedAt = now()
    broken = null
    let created: ChecksWorkerLike | null
    try {
      created = createWorker()
    } catch {
      created = null
    }
    if (!created) {
      fail('start')
      return null
    }
    created.onmessage = (event) => {
      const reply = event.data
      if (!running || reply.id !== running.id) return
      if (!reply.ok) {
        fail('threw', reply.error)
        return
      }
      const done = running
      clearTimeout(done.timer)
      running = null
      done.resolve(reply.result)
      pump()
    }
    created.onerror = () => fail('start')
    worker = created
    return created
  }

  const pump = () => {
    if (running || !waiting || disposed) return
    const ask = waiting
    waiting = null
    const target = worker ?? start()
    if (!target) {
      ask.reject(new ChecksFailed(broken ?? 'start'))
      return
    }
    const id = nextId++
    const timer = setTimeout(() => fail('timeout'), limitMs)
    running = { ...ask, id, timer }
    try {
      target.postMessage({ id, files: ask.files, options: ask.options, ...(options.fault?.() ? { fault: 'throw' as const } : {}) })
    } catch {
      fail('start')
    }
  }

  return {
    run(files, runOptions = {}) {
      if (disposed) return Promise.resolve(null)
      if (broken) {
        // by itself at most once a minute; Retry starts one at once
        if (now() - startedAt < restartEveryMs) return Promise.reject(new ChecksFailed('broken'))
        stopWorker()
        if (!start()) return Promise.reject(new ChecksFailed('start'))
      }
      return new Promise<SpecChecksResult | null>((resolve, reject) => {
        waiting?.resolve(null)
        waiting = { files, options: runOptions, resolve, reject }
        pump()
      })
    },
    restart() {
      if (disposed) return
      if (running) {
        clearTimeout(running.timer)
        running.resolve(null)
        running = null
      }
      stopWorker()
      start()
    },
    get broken() {
      return broken
    },
    dispose() {
      disposed = true
      if (running) {
        clearTimeout(running.timer)
        running.resolve(null)
        running = null
      }
      waiting?.resolve(null)
      waiting = null
      stopWorker()
    },
  }
}
