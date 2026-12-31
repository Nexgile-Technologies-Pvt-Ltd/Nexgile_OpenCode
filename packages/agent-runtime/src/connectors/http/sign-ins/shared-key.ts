/**
 * A token that both sides sign with the same words (JWT with HS256, RFC 7515 and RFC 7518, 3.2), for an address that takes no key of an account, such as the one
 * with which somebody starts a workflow. The words themselves go over no line. The token holds for five minutes, and says of the body which one it is for.
 */
import { createHash, createHmac, randomUUID } from 'node:crypto'
import { CallFailure } from '../../failure.ts'
import { FileBody } from '../file-body.ts'
import type { HttpRequest } from '../request.ts'

/** A shorter one can be found by trying, by whoever has seen a single token. */
export const LEAST_SHARED_BYTES = 24
const HOLDS_S = 300
/** The clock over there can be a little behind. */
const BEFORE_S = 30

export function sharedKey(words: string | undefined, system: string): Buffer {
  if (words === undefined) throw new CallFailure('not_sent', 'no_signing_key', `The connection to ${system} has no words of its own for signing ("signing_key"), and without them nothing goes to this address. An administrator writes them into the secret of the connection.`)
  const key = Buffer.from(words, 'utf8')
  if (key.byteLength < LEAST_SHARED_BYTES) throw new CallFailure('not_sent', 'bad_secret', `The words for signing in the secret of the connection to ${system} have fewer than ${LEAST_SHARED_BYTES} signs, and could be guessed.`)
  return key
}

const encoded = (value: object): string => Buffer.from(JSON.stringify(value)).toString('base64url')

export function tokenOver({ body, url }: Pick<HttpRequest, 'body' | 'url'>, key: Buffer, now: Date): string {
  const at = Math.floor(now.getTime() / 1000)
  const digest = body instanceof FileBody ? body.digest : createHash('sha256').update(typeof body === 'string' ? Buffer.from(body, 'utf8') : (body ?? new Uint8Array())).digest('hex')
  const text = `${encoded({ alg: 'HS256', typ: 'JWT' })}.${encoded({ iss: 'nexgile', aud: new URL(url).pathname, jti: randomUUID(), iat: at - BEFORE_S, exp: at + HOLDS_S, body_sha256: digest })}`
  return `${text}.${createHmac('sha256', key).update(text).digest('base64url')}`
}
