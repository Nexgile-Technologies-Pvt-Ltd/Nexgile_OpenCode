/**
 * One message to one push service (RFC 8030), for EVR-1. The address comes from a browser, so it goes only to the push services
 * of the known browsers (`pushService`), through the same guard as every call to a host that somebody else named (http/safe-fetch.ts),
 * and nothing of the answer is kept but what it means:
 *
 * - `sent`: the service has it. It says nothing about the device, which says itself that a message arrived;
 * - `gone`: the browser gave the address up (404, 410): the device ends;
 * - `later`: too many (429, and 406 at Microsoft), or the service has trouble (5xx, no answer);
 * - `refused`: anything else. Trying again would not help, and the reason is ours.
 */
import { safeFetch, SafeFetchError } from '../../http/safe-fetch.ts'
import { pushService, type PushService } from './web-push.ts'

export type PushResult = { result: 'sent' } | { result: 'gone' } | { result: 'later'; afterMs: number | null; why: string } | { result: 'refused'; why: string }

export interface PushRequest {
  endpoint: string
  body: Uint8Array
  authorization: string
  /** How long the service keeps it for a device that is off. */
  ttlSeconds: number
  urgency: 'high' | 'normal' | 'low'
  topic: string
}

export type PushTransport = (request: PushRequest) => Promise<PushResult>

const TIMEOUT_MS = 10_000

export function pushTransport(o: { testOrigin: string | null; now?: () => number }): PushTransport {
  return async (r) => {
    const to = pushService(r.endpoint, o.testOrigin)
    if (!to) return { result: 'refused', why: 'not_a_push_service' }
    const headers = {
      Authorization: r.authorization,
      'Content-Encoding': 'aes128gcm',
      'Content-Type': 'application/octet-stream',
      TTL: String(r.ttlSeconds),
      Urgency: r.urgency,
      Topic: r.topic,
    }
    try {
      const { status, retryAfter } = to.service === 'test' ? await direct(to.endpoint, headers, r.body) : await guarded(to.endpoint, headers, r.body)
      return resultOf(status, to.service, retryAfter, o.now?.() ?? Date.now())
    } catch (err) {
      return { result: 'later', afterMs: null, why: err instanceof SafeFetchError ? err.reason : 'network' }
    }
  }
}

async function guarded(url: string, headers: Record<string, string>, body: Uint8Array): Promise<{ status: number; retryAfter: string | null }> {
  const res = await safeFetch(url, { out: 'push', method: 'POST', headers, sensitiveHeaders: ['authorization'], body, timeoutMs: TIMEOUT_MS, readBody: false })
  return { status: res.status, retryAfter: res.headers.get('retry-after') }
}

/** The made-up push service of the tests and of a developer's machine, on this machine (`PLATFORM_PUSH_TEST_ORIGIN`). */
async function direct(url: string, headers: Record<string, string>, body: Uint8Array): Promise<{ status: number; retryAfter: string | null }> {
  const res = await fetch(url, { method: 'POST', headers, body: body as Uint8Array<ArrayBuffer>, redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT_MS) })
  await res.body?.cancel()
  return { status: res.status, retryAfter: res.headers.get('retry-after') }
}

export function resultOf(status: number, service: PushService, retryAfter: string | null, now: number): PushResult {
  if (status >= 200 && status < 300) return { result: 'sent' }
  if (status === 404 || status === 410) return { result: 'gone' }
  if (status === 429 || status >= 500 || (status === 406 && service === 'microsoft')) return { result: 'later', afterMs: waitOf(retryAfter, now), why: `status_${status}` }
  return { result: 'refused', why: `status_${status}` }
}

/** `Retry-After` in seconds or as a date; at most a day. */
function waitOf(retryAfter: string | null, now: number): number | null {
  if (!retryAfter) return null
  const ms = /^\d{1,9}$/.test(retryAfter.trim()) ? Number(retryAfter) * 1000 : Date.parse(retryAfter) - now
  return Number.isFinite(ms) && ms > 0 ? Math.min(ms, 86_400_000) : null
}
