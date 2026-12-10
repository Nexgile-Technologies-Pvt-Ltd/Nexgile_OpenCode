/**
 * What the KMS providers that speak HTTP themselves share (PLT-20: `gcp-kms`, `azure-key-vault`, `oci-vault`; `aws-kms`
 * uses the AWS SDK, which does the same with its own retry): a time limit on every attempt, a retry of what a key service
 * answers when it is busy or briefly away, and failures that carry a short code only, never a URL with a token, a
 * request or response body, a key or a value.
 *
 * - Each attempt has `KMS_CALL_TIMEOUT_MS`; a call makes at most `KMS_ATTEMPTS` attempts, waiting 100 ms then 400 ms
 *   (with jitter) between them, and only after a network failure, a time-out, 408, 429 or a 5xx. Every other answer is
 *   final at once: a 400 for a changed ciphertext must not be tried three times.
 * - Wrap and unwrap are idempotent (a retried encrypt only makes another ciphertext), so retrying is safe.
 */
import { KeyUnavailableError } from './provider.ts'

/** The time limit of one attempt. */
export const KMS_CALL_TIMEOUT_MS = 5_000
/** Attempts per call (the first one included). */
export const KMS_ATTEMPTS = 3
const BACKOFF_MS = [100, 400]

/** A fetch failure's code (`ConnectionRefused`, `ECONNRESET`, `timeout` …), never its message or URL. */
export function fetchCodeOf(err: unknown): string {
  const e = err as { name?: string; code?: unknown }
  if (e?.name === 'TimeoutError' || e?.name === 'AbortError') return 'timeout'
  const code = typeof e?.code === 'string' ? e.code : (e?.name ?? 'error')
  return /^[A-Za-z0-9_.-]{1,64}$/.test(code) ? code : 'error'
}

/** True for an answer worth another attempt. */
export function retryableStatus(status: number): boolean {
  return status === 408 || status === 429 || status >= 500
}

export interface KmsRequest {
  method: 'GET' | 'POST'
  url: string
  headers: Record<string, string>
  body?: string
}

export interface KmsCallOptions {
  fetch?: typeof fetch
  /** Builds the request of each attempt (a signature or a token may need to be fresh). */
  request: () => Promise<KmsRequest>
  /** The key the call is for (`provider_unavailable` names it). */
  kekId: string
  timeoutMs?: number
  attempts?: number
  sleep?: (ms: number) => Promise<void>
}

export interface KmsAnswer {
  status: number
  /** The parsed JSON body, or null when it is not JSON. */
  json: Record<string, unknown> | null
}

/**
 * Sends one KMS call with the retry above and answers the last status with its JSON body. Throws
 * `KeyUnavailableError('provider_unavailable')` when no answer came, and passes on a `KeyUnavailableError` the request
 * builder threw (credentials that could not be had).
 */
export async function kmsCall(options: KmsCallOptions): Promise<KmsAnswer> {
  const f = options.fetch ?? fetch
  const attempts = options.attempts ?? KMS_ATTEMPTS
  const sleep = options.sleep ?? ((ms: number) => Bun.sleep(ms))
  let lastCode = 'error'
  for (let attempt = 1; attempt <= attempts; attempt++) {
    if (attempt > 1) {
      const base = BACKOFF_MS[Math.min(attempt - 2, BACKOFF_MS.length - 1)] as number
      await sleep(base + Math.floor(Math.random() * base * 0.25))
    }
    const req = await options.request()
    let res: Response
    try {
      res = await f(req.url, {
        method: req.method,
        headers: req.headers,
        ...(req.body !== undefined ? { body: req.body } : {}),
        signal: AbortSignal.timeout(options.timeoutMs ?? KMS_CALL_TIMEOUT_MS),
        redirect: 'error',
      })
    } catch (err) {
      lastCode = fetchCodeOf(err)
      continue
    }
    let json: Record<string, unknown> | null = null
    try {
      const text = await res.text()
      const parsed: unknown = text === '' ? null : JSON.parse(text)
      json = parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null
    } catch (err) {
      if ((err as { name?: string })?.name === 'TimeoutError' || (err as { name?: string })?.name === 'AbortError') {
        lastCode = 'timeout'
        continue
      }
      json = null
    }
    if (retryableStatus(res.status) && attempt < attempts) {
      lastCode = `status_${res.status}`
      continue
    }
    return { status: res.status, json }
  }
  throw new KeyUnavailableError('provider_unavailable', options.kekId, lastCode)
}

/** A service's error code when it is a short identifier (`INVALID_ARGUMENT`, `BadParameter` …), else ''. */
export function safeCode(value: unknown): string {
  return typeof value === 'string' && /^[A-Za-z][A-Za-z0-9_.]{0,63}$/.test(value) ? value : ''
}

/** `provider_unavailable` for a final answer that is not a decryption failure. */
export function unavailableFor(kekId: string, status: number, code: string): KeyUnavailableError {
  return new KeyUnavailableError('provider_unavailable', kekId, code ? `status_${status}_${code}` : `status_${status}`)
}

export const b64 = (bytes: Uint8Array) => Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64')
export const b64url = (bytes: Uint8Array) => Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64url')

/** Bytes of a base64 or base64url string, or null when it is not one. */
export function fromB64(value: unknown): Uint8Array | null {
  if (typeof value !== 'string' || !/^[A-Za-z0-9+/_-]*={0,2}$/.test(value)) return null
  return new Uint8Array(Buffer.from(value, value.includes('-') || value.includes('_') ? 'base64url' : 'base64'))
}
