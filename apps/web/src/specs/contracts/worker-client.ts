/**
 * The page's side of the API contracts worker (DSI-1, `contract-worker.ts`). One task at a time; of the tasks that
 * wait, the newest of each `lane` counts (the earlier one answers undefined), so typing never leaves a queue of checks behind.
 * A task that takes longer than {@link CONTRACT_TASK_LIMIT_MS}, a worker that cannot start and one that fails end the
 * worker: the task is refused with why, and the next one starts a new worker.
 */
import type { SpecCheckFinding } from '@nexgile/spec-model/checks'
import type { ContractOutline, ContractRouteDetails } from '@nexgile/spec-model/contracts/view'

/** A 2 MB file takes about 1 s where the server checks it; a slow laptop has time enough, a file made to hang has not. */
export const CONTRACT_TASK_LIMIT_MS = 15_000

/** A contract and the other contracts of the project it refers to, by path. */
export interface ContractTexts {
  path: string
  text: string
  others: ReadonlyArray<readonly [path: string, text: string]>
}

export type ContractTask =
  | ({ task: 'check'; name: string } & ContractTexts)
  | ({ task: 'outline' } & ContractTexts)
  | ({ task: 'route'; route: string } & ContractTexts)
  /** Where a component (`schemas/Order`) begins in the text; null for one that is not there. */
  | { task: 'component'; component: string; text: string }

/** `missing`: the files it, or one of the others, refers to that did not come with the task (`references.ts` reads them). */
export type ContractTaskResult<T extends ContractTask> = T extends { task: 'check' }
  ? { findings: SpecCheckFinding[]; omitted: number; missing: string[] }
  : T extends { task: 'outline' }
    ? { outline: ContractOutline | null; missing: string[] }
    : T extends { task: 'component' }
      ? number | null
      : ContractRouteDetails | null

export interface ContractRequest {
  id: number
  task: ContractTask
}

export type ContractReply = { id: number; ok: true; result: ContractTaskResult<ContractTask> } | { id: number; ok: false; error: string }

/** A worker as the client uses it (a test passes its own). */
export interface ContractWorkerLike {
  onmessage: ((event: { data: ContractReply }) => void) | null
  onerror: ((event: unknown) => void) | null
  postMessage(message: ContractRequest): void
  terminate(): void
}

export type ContractFailureReason = 'threw' | 'start' | 'timeout'

export class ContractWorkFailed extends Error {
  override readonly name = 'ContractWorkFailed'

  constructor(readonly reason: ContractFailureReason, readonly errorName?: string) {
    super(`The API contract could not be read (${reason}).`)
  }

  /** What the editor's report names (`report.ts`). */
  get code(): string {
    return this.reason
  }
}

/** The worker of the build (`contract-worker.ts`), or null where a page has no workers. */
export function browserContractWorker(): ContractWorkerLike | null {
  if (typeof Worker === 'undefined') return null
  return new Worker(new URL('./contract-worker.ts', import.meta.url), { type: 'module', name: 'spec-contracts' }) as unknown as ContractWorkerLike
}

export interface ContractClient {
  /** Undefined when a newer task of the same `lane` took its place before it began. */
  run<T extends ContractTask>(task: T, lane?: string): Promise<ContractTaskResult<T> | undefined>
  dispose(): void
}

export interface ContractClientOptions {
  createWorker?: () => ContractWorkerLike | null
  limitMs?: number
}

interface Ask {
  task: ContractTask
  resolve: (result: never) => void
  reject: (error: Error) => void
}

export function createContractClient(options: ContractClientOptions = {}): ContractClient {
  const createWorker = options.createWorker ?? browserContractWorker
  const limitMs = options.limitMs ?? CONTRACT_TASK_LIMIT_MS
  let worker: ContractWorkerLike | null = null
  let nextId = 1
  let running: (Ask & { id: number; timer: ReturnType<typeof setTimeout> }) | null = null
  const waiting = new Map<string, Ask>()

  const stopWorker = () => {
    if (worker) {
      worker.onmessage = null
      worker.onerror = null
      worker.terminate()
    }
    worker = null
  }

  /** Ends the running task with `reason`, and the worker with it; the tasks that wait get a new one. */
  const fail = (reason: ContractFailureReason, errorName?: string) => {
    stopWorker()
    const failed = running
    running = null
    if (failed) {
      clearTimeout(failed.timer)
      failed.reject(new ContractWorkFailed(reason, errorName))
    }
    pump()
  }

  const start = (): ContractWorkerLike | null => {
    let created: ContractWorkerLike | null
    try {
      created = createWorker()
    } catch {
      created = null
    }
    if (!created) return null
    created.onmessage = (event) => {
      const reply = event.data
      if (!running || reply.id !== running.id) return
      const done = running
      clearTimeout(done.timer)
      running = null
      // a task that threw leaves the worker as it was: the next text may be a good one
      if (reply.ok) done.resolve(reply.result as never)
      else done.reject(new ContractWorkFailed('threw', reply.error))
      pump()
    }
    created.onerror = () => fail('start')
    return created
  }

  const pump = () => {
    if (running) return
    const next = waiting.entries().next()
    if (next.done) return
    const [lane, ask] = next.value
    waiting.delete(lane)
    worker ??= start()
    if (!worker) {
      ask.reject(new ContractWorkFailed('start'))
      pump()
      return
    }
    const id = nextId++
    running = { ...ask, id, timer: setTimeout(() => fail('timeout'), limitMs) }
    worker.postMessage({ id, task: ask.task })
  }

  return {
    run(task, lane = task.task) {
      return new Promise((resolve, reject) => {
        waiting.get(lane)?.resolve(undefined as never)
        // at the end of the line: another lane's older task goes first
        waiting.delete(lane)
        waiting.set(lane, { task, resolve: resolve as (result: never) => void, reject })
        pump()
      })
    },
    dispose() {
      stopWorker()
      if (running) {
        clearTimeout(running.timer)
        running.resolve(undefined as never)
        running = null
      }
      for (const ask of waiting.values()) ask.resolve(undefined as never)
      waiting.clear()
    },
  }
}

let pageClient: ContractClient | null = null

/** The page's one client. */
export function contractClient(): ContractClient {
  pageClient ??= createContractClient()
  return pageClient
}
