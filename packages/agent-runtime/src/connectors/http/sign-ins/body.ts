/** A signature over what is sent (HMAC, RFC 2104), in the way that the settings write down for this system. */
import { createHash, createHmac, randomUUID } from 'node:crypto'
import { CallFailure } from '../../failure.ts'
import { FileBody } from '../file-body.ts'
import type { HttpRequest } from '../request.ts'
import type { BodyWord, SignedBodySettings } from './settings.ts'

/** The bytes of the key. A key in a form that it does not have would sign, and each signature would be wrong. */
export function keyOf(text: string, as: SignedBodySettings['key_is'], system: string): Buffer {
  if (as === undefined || as === 'text') return Buffer.from(text, 'utf8')
  const plain = text.trim()
  const isRight = as === 'hex' ? /^([0-9a-f]{2})+$/i.test(plain) : /^[A-Za-z0-9+/_-]+={0,2}$/.test(plain)
  if (!isRight) throw new CallFailure('not_sent', 'bad_secret', `The secret of the connection to ${system} is not written in ${as}, as "key_is" says.`)
  // both alphabets of base64
  return Buffer.from(plain, as)
}

/** The headers with which this request leaves. */
export function signedBody(settings: SignedBodySettings, key: Buffer, { method, url, body }: Pick<HttpRequest, 'method' | 'url' | 'body'>, now: Date): Record<string, string> {
  const { header, value = '{signature}', over, digest = 'sha256', written = 'hex', headers = {}, key_id = '', time_as: timeAs = 'seconds' } = settings
  const { pathname, search } = new URL(url)
  const digestOfBody = (): Buffer => (body instanceof FileBody ? Buffer.from(body.digest, 'hex') : createHash('sha256').update(typeof body === 'string' ? Buffer.from(body, 'utf8') : (body ?? new Uint8Array())).digest())
  const words: Record<BodyWord, () => string> = {
    method: () => method,
    path: () => pathname,
    query: () => search.slice(1),
    path_and_query: () => pathname + search,
    url: () => url,
    time: () => moment,
    number: () => number,
    key_id: () => key_id,
    body: () => {
      if (typeof body === 'string' || body === null) return body ?? ''
      throw new CallFailure('not_sent', 'bad_connection', 'The settings of the connection sign "{body}", and a file is no text. Sign "{body_sha256}" there, when the system takes it.')
    },
    body_sha256: () => digestOfBody().toString('hex'),
    body_sha256_base64: () => digestOfBody().toString('base64'),
  }
  const moment = timeAs === 'iso' ? now.toISOString().replace(/\.\d{3}/, '') : String(timeAs === 'seconds' ? Math.floor(now.getTime() / 1000) : now.getTime())
  const number = randomUUID()
  // in one pass, so that a "{time}" in the body stays what it is
  const filled = (pattern: string, more: Record<string, () => string> = {}) => pattern.replace(/\{([a-z0-9_]+)\}/g, (_, name: string) => ({ ...words, ...more })[name]!())
  const signature = createHmac(digest, key).update(filled(over), 'utf8').digest(written)
  const own = { signature: () => signature }
  return Object.fromEntries([...Object.entries(headers), [header, value] as const].map(([name, pattern]) => [name, filled(pattern, own)]))
}
