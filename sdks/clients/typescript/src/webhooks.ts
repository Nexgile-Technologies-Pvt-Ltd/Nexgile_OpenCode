/** Is a call from the Runtime? (docs/agents/programs.md, in the form of https://www.standardwebhooks.com) */
import { WrongSignature } from './errors.ts'

const ID = /^[A-Za-z0-9._:~+/=@-]{1,255}$/

export interface WebhookOptions {
  /** Milliseconds since 1970. Now, without it. */
  now?: number
  /** A call that is older is refused: it can be a copy that somebody sends again. Five minutes without it. */
  oldestMs?: number
}

/** A call of the Runtime, such as `{ type: 'run.done', timestamp, data: { run, result, … } }`. */
export interface WebhookCall {
  type: string
  timestamp: string
  data: Record<string, unknown>
}

const bytesOf = (base64: string): Uint8Array<ArrayBuffer> => Uint8Array.from(atob(base64), (sign) => sign.charCodeAt(0))

/**
 * What the Runtime says with a call, when it is from the Runtime and not older than five minutes. Give the bytes as they came. `secret` can be
 * two, while one takes the place of the other. The same call can come twice: keep its `webhook-id` for a day, and do nothing a second time.
 */
export async function checkWebhook(body: Uint8Array | string, headers: Headers | Record<string, string | string[] | undefined>, secret: string | readonly string[], { now = Date.now(), oldestMs = 300_000 }: WebhookOptions = {}): Promise<WebhookCall> {
  const given = headers instanceof Headers ? headers : new Headers(Object.entries(headers).flatMap(([name, value]): Array<[string, string]> => (value === undefined ? [] : [[name, String(value)]])))
  const [id, at] = [given.get('webhook-id') ?? '', given.get('webhook-timestamp') ?? '']
  if (!ID.test(id) || !/^\d{1,11}$/.test(at)) throw new WrongSignature('This call has no signature of the Runtime.')
  const [before, bytes] = [new TextEncoder().encode(`${id}.${at}.`), typeof body === 'string' ? new TextEncoder().encode(body) : body]
  const signed = new Uint8Array(before.length + bytes.length)
  signed.set(before)
  signed.set(bytes, before.length)
  let isRight = false
  for (const one of typeof secret === 'string' ? [secret] : secret) {
    const raw = one.startsWith('whsec_') ? bytesOf(one.slice(6)) : new TextEncoder().encode(one)
    if (raw.length < 24) throw new TypeError('The secret of a webhook has at least 24 bytes.')
    const key = await crypto.subtle.importKey('raw', raw, { name: 'HMAC', hash: 'SHA-256' }, false, ['verify'])
    for (const signature of (given.get('webhook-signature') ?? '').split(' ').slice(0, 10)) {
      if (!/^v1,[A-Za-z0-9+/]{43}=$/.test(signature)) continue
      if (await crypto.subtle.verify('HMAC', key, bytesOf(signature.slice(3)), signed)) isRight = true
    }
  }
  if (!isRight) throw new WrongSignature('The signature of this call is not right.')
  if (Math.abs(now - Number(at) * 1000) > oldestMs) throw new WrongSignature('This call is too old, so it can be a copy that somebody sends again.')
  return JSON.parse(new TextDecoder().decode(bytes)) as WebhookCall
}
