/**
 * The workspace's data keys (RUN-04 step 3): PLT-09's `workspaceProtectorKey`, fetched from PLT-15's
 * `GET /internal/v1/runner/protector-key` before the engine loads, or in dev mode read from
 * `NEXGILE_RUNNER_DEV_DATA_KEY_FILE`. `current` encrypts; `previous` (every retired key, newest first)
 * still decrypts a credential file written with one, so the runner can re-encrypt it (step 7).
 *
 * The keys live only in this process's memory, in buffers of their own (never the shared Buffer pool),
 * never in the environment or a file, and `zero()` overwrites them at shutdown. The base64 text of the
 * platform's answer is a JavaScript string the runtime may keep until it is collected; RUN-16 makes the
 * process non-dumpable and hides it from agent commands.
 *
 * A fetch is retried (each call already has RUN-01's 3 retries) until 60 s have passed, then the runner
 * exits 75 so the provider starts it again. A 4xx answer is the platform's refusal and is not retried.
 */
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { ProtectorKeyResponse } from '@nexgile/platform-client/internal'
import { logEvent } from './log.ts'
import { PlatformApiError, type PlatformApi } from './platform-api.ts'
import { EXIT_TEMPFAIL } from './volume.ts'

export const DATA_KEY_BYTES = 32
export const DATA_KEY_DEADLINE_MS = 60_000

export interface DataKey {
  keyId: string
  key: Buffer
}

export class DataKeySet {
  private zeroed = false
  constructor(readonly current: DataKey, readonly previous: readonly DataKey[]) {
    const ids = new Set<string>()
    for (const k of [current, ...previous]) {
      if (ids.has(k.keyId)) throw new DataKeyError(`the key id ${k.keyId} appears twice`)
      ids.add(k.keyId)
      if (k.key.length !== DATA_KEY_BYTES) throw new DataKeyError(`the key ${k.keyId} is not ${DATA_KEY_BYTES} bytes`)
    }
  }

  /** The key with this id (current or previous), or null. */
  find(keyId: string): DataKey | null {
    if (this.zeroed) return null
    if (this.current.keyId === keyId) return this.current
    return this.previous.find(k => k.keyId === keyId) ?? null
  }

  ids(): string[] {
    return [this.current.keyId, ...this.previous.map(k => k.keyId)]
  }

  /** Overwrites every key with zeros; the set finds nothing afterwards. */
  zero(): void {
    for (const k of [this.current, ...this.previous]) k.key.fill(0)
    this.zeroed = true
  }

  get isZeroed(): boolean {
    return this.zeroed
  }
}

export class DataKeyError extends Error {
  constructor(message: string, readonly exitCode: number = EXIT_TEMPFAIL) {
    super(message)
    this.name = 'DataKeyError'
  }
}

/** 32 bytes from base64, copied into a buffer of its own; the decoded temporary is zeroed. */
export function decodeDataKey(base64: string): Buffer {
  const decoded = Buffer.from(base64, 'base64')
  try {
    if (decoded.length !== DATA_KEY_BYTES || decoded.toString('base64') !== base64) throw new DataKeyError(`a data key must be ${DATA_KEY_BYTES} bytes in base64`)
    const key = Buffer.alloc(DATA_KEY_BYTES)
    decoded.copy(key)
    return key
  } finally {
    decoded.fill(0)
  }
}

export interface FetchDataKeysOptions {
  deadlineMs?: number
  /** Pause between two calls after a failure (default 2 s). */
  pauseMs?: number
  now?: () => number
  sleep?: (ms: number) => Promise<void>
}

/** `GET protector-key` until it answers, or `DataKeyError` (exit 75) after the deadline or on a 4xx. */
export async function fetchDataKeys(api: PlatformApi, token: () => string, opts: FetchDataKeysOptions = {}): Promise<DataKeySet> {
  const deadlineMs = opts.deadlineMs ?? DATA_KEY_DEADLINE_MS
  const pauseMs = opts.pauseMs ?? 2_000
  const now = opts.now ?? (() => performance.now())
  const sleep = opts.sleep ?? (ms => new Promise<void>(r => setTimeout(r, ms)))
  const started = now()
  for (let attempt = 1; ; attempt++) {
    try {
      const answer = await api.call({ method: 'GET', route: 'protector-key', token: token(), schema: ProtectorKeyResponse })
      const set = new DataKeySet(
        { keyId: answer.keyId, key: decodeDataKey(answer.key) },
        answer.previous.map(p => ({ keyId: p.keyId, key: decodeDataKey(p.key) })),
      )
      logEvent('data_key.fetch', { result: 'ok', keyId: set.current.keyId, previous: set.previous.length, attempt, ms: Math.round(now() - started) })
      return set
    } catch (error) {
      const status = error instanceof PlatformApiError ? error.status : null
      const code = error instanceof PlatformApiError ? error.code : error instanceof DataKeyError ? 'invalid_key' : 'error'
      const refused = error instanceof DataKeyError || (status !== null && status >= 400 && status < 500 && status !== 408 && status !== 429)
        || (error instanceof PlatformApiError && error.code === 'invalid_answer')
      const elapsed = now() - started
      if (refused || elapsed >= deadlineMs) {
        logEvent('data_key.fetch', { result: 'failed', status, code: code ?? null, attempt, seconds: Math.round(elapsed / 1000) }, 'error')
        throw new DataKeyError(refused
          ? `the platform refused the data key (${status ?? code}); the runner will be started again`
          : `the data key could not be fetched in ${Math.round(deadlineMs / 1000)} s; the runner will be started again`)
      }
      logEvent('data_key.fetch', { result: 'retry', status, code: code ?? null, attempt }, 'warn')
      await sleep(Math.min(pauseMs, Math.max(0, deadlineMs - elapsed)))
    }
  }
}

/**
 * Dev mode's key: 32 random bytes in base64 (`openssl rand -base64 32`), one line. The key id is
 * `dev_` and the first 8 hex digits of its SHA-256, so another key file reads as another key id (the
 * store locks) instead of an authentication failure.
 */
export function readDevDataKey(file: string): DataKeySet {
  let text: string
  try {
    text = readFileSync(file, 'utf8').trim()
  } catch {
    throw new DataKeyError('NEXGILE_RUNNER_DEV_DATA_KEY_FILE names a file the runner cannot read', 78)
  }
  let key: Buffer
  try {
    key = decodeDataKey(text)
  } catch {
    throw new DataKeyError('NEXGILE_RUNNER_DEV_DATA_KEY_FILE must hold 32 bytes in base64 (openssl rand -base64 32)', 78)
  }
  const keyId = `dev_${createHash('sha256').update(key).digest('hex').slice(0, 8)}`
  logEvent('data_key.fetch', { result: 'ok', source: 'dev_key_file', keyId })
  return new DataKeySet({ keyId, key }, [])
}
