/**
 * The records of a writer's suggestions (SPC-04 step 3): `POST …/suggestions/register` once per new suggestion, after
 * its first mark is in the document. The route is idempotent per person (the same id from its author answers 200), so
 * a request that failed on the network or with a 5xx, 429 or 401 is sent again, after 1, 2, 4 … at most 60 s, and at
 * once when the browser is back online.
 *
 * The ids not registered yet are kept in this browser's storage per person and document, so a page closed before
 * they were sent sends them when the document opens again in Suggesting. A refusal that will not change (400, 403,
 * 404, 409 `suggestion_id_taken`) drops the id and is reported (`onGiveUp`); the marks stay in the document, and
 * the outdated check leaves records alone that were never registered.
 */
import type { RegisterSuggestionBody } from '@nexgile/platform-client'
import { codeOf, statusOf } from '../../shell/errors'

export const REGISTER_BACKOFF_MS = { first: 1000, max: 60_000 } as const

export interface RegistrarOptions {
  register: (body: RegisterSuggestionBody) => Promise<unknown>
  /** Where ids not registered yet are kept (localStorage); null keeps them in memory only. */
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null
  storageKey: string
  onGiveUp?: (id: string, error: unknown) => void
  setTimer?: (fn: () => void, ms: number) => unknown
  clearTimer?: (handle: unknown) => void
  /** The window, for `online`. */
  target?: Pick<Window, 'addEventListener' | 'removeEventListener'> | null
}

export interface Registrar {
  add(body: RegisterSuggestionBody): void
  /** The ids not registered yet. */
  pending(): string[]
  /** Sends what is waiting now. */
  flush(): Promise<void>
  stop(): void
}

/** Whether a failed register may work when sent again. */
export function registerRetryable(error: unknown): boolean {
  const status = statusOf(error)
  // no answer (the network, a timeout) or not an API error at all; status 0 with another code is the client's own
  // check of the body, which will not pass the next time either
  if (status === undefined) return true
  if (status === 0) return codeOf(error) === 'network' || codeOf(error) === 'timeout'
  return status === 401 || status === 408 || status === 429 || status >= 500
}

function readQueue(storage: RegistrarOptions['storage'], key: string): RegisterSuggestionBody[] {
  try {
    const raw = storage?.getItem(key)
    if (!raw) return []
    const parsed = JSON.parse(raw) as unknown
    return Array.isArray(parsed) ? (parsed.filter((b) => b && typeof b === 'object' && typeof (b as { id?: unknown }).id === 'string') as RegisterSuggestionBody[]) : []
  } catch {
    return []
  }
}

export function createRegistrar(options: RegistrarOptions): Registrar {
  const setTimer = options.setTimer ?? ((fn, ms) => setTimeout(fn, ms))
  const clearTimer = options.clearTimer ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>))
  const queue = new Map<string, RegisterSuggestionBody>()
  for (const body of readQueue(options.storage, options.storageKey)) queue.set(body.id, body)
  let delay: number = REGISTER_BACKOFF_MS.first
  let timer: unknown = null
  let running: Promise<void> | null = null
  let stopped = false

  const save = () => {
    try {
      if (queue.size === 0) options.storage?.removeItem(options.storageKey)
      else options.storage?.setItem(options.storageKey, JSON.stringify([...queue.values()]))
    } catch {
      // a full or blocked storage keeps them for this page only
    }
  }

  const schedule = () => {
    if (stopped || timer !== null || queue.size === 0) return
    timer = setTimer(() => {
      timer = null
      void flush()
    }, delay)
    delay = Math.min(delay * 2, REGISTER_BACKOFF_MS.max)
  }

  const sendAll = async () => {
    let failed = false
    for (const body of [...queue.values()]) {
      if (stopped) return
      try {
        await options.register(body)
        queue.delete(body.id)
      } catch (error) {
        if (registerRetryable(error)) {
          failed = true
          break
        }
        queue.delete(body.id)
        options.onGiveUp?.(body.id, error)
      }
    }
    save()
    if (failed) schedule()
    else delay = REGISTER_BACKOFF_MS.first
  }

  const flush = (): Promise<void> => {
    if (running) return running
    if (timer !== null) {
      clearTimer(timer)
      timer = null
    }
    running = sendAll().finally(() => {
      running = null
      // added while the others were on their way
      if (queue.size > 0 && timer === null && !stopped) void flush()
    })
    return running
  }

  const online = () => {
    delay = REGISTER_BACKOFF_MS.first
    void flush()
  }
  options.target?.addEventListener('online', online)
  if (queue.size > 0) void flush()

  return {
    add(body) {
      queue.set(body.id, body)
      save()
      void flush()
    },
    pending: () => [...queue.keys()],
    flush,
    stop() {
      stopped = true
      if (timer !== null) clearTimer(timer)
      timer = null
      options.target?.removeEventListener('online', online)
    },
  }
}
