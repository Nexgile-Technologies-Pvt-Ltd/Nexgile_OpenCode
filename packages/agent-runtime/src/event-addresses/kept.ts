/**
 * A message as it is kept (FLW-2, #2063): compressed, and encrypted with a key of its own that only a key of the settings opens. What shows who sent it
 * is never a part of it: a signature may stand there, a key, a password or a cookie never.
 */
import { randomBytes } from 'node:crypto'
import { deflateRawSync, inflateRawSync } from 'node:zlib'
import type { Json } from '../contracts/json.ts'
import { decrypt, encrypt, type RuntimeKeys } from '../record/case-keys.ts'
import { openSecret, sealSecret } from '../secrets/stored.ts'
import type { EventMessageRow } from '../store/index.ts'
import type { Message } from './forms.ts'
import type { Sign } from './setting.ts'

/** Either what stood in a message that was proven, or the text of one that nobody could read or prove. */
export interface KeptMessage {
  headers: Record<string, string>
  type: string | null
  body?: Json
  text?: string
  /** The access key of the area with which it came, by its id. */
  accessKey?: string
}

const MOST_HEADERS = 60
const LONGEST_HEADER = 2_000
const LEFT_OUT = /authorization|cookie|token|secret|password|passwd|credential|api-?key|^(?:x-)?key$|client-cert|clientcert|^x-forwarded|^forwarded$|^via$|^host$|^connection$|^content-length$|^accept|^cf-|^x-real-ip$|^traceparent$|^tracestate$/

/** The headers that a mapping may use and that help to see what came. The one with a key goes, whatever its name. */
export function headersToKeep(headers: Iterable<[string, string]>, sign: Sign): Record<string, string> {
  const bare = 'header' in sign && sign.form === 'header' ? sign.header : null
  const kept: Record<string, string> = {}
  let count = 0
  for (const [given, value] of headers) {
    const name = given.toLowerCase()
    if (LEFT_OUT.test(name) || name === bare || value.length > LONGEST_HEADER) continue
    if (++count > MOST_HEADERS) break
    kept[name] = value
  }
  return kept
}

export const messageOf = (kept: KeptMessage): Message => ({
  headerOf: (name) => (Object.hasOwn(kept.headers, name.toLowerCase()) ? kept.headers[name.toLowerCase()]! : null),
  query: {},
  bytes: Buffer.from(kept.text ?? '', 'utf8'),
  certificate: null,
})

type Sealed = Pick<EventMessageRow, 'body' | 'ciphertext' | 'keyId'>
const aboutMessage = (areaId: string, id: string): string => JSON.stringify(['event_message_body', areaId, id])

export function sealMessage(keys: RuntimeKeys, areaId: string, id: string, kept: KeptMessage): Sealed {
  const key = randomBytes(32)
  const body = encrypt(key, aboutMessage(areaId, id), deflateRawSync(Buffer.from(JSON.stringify(kept)), { level: 3 }))
  return { body, ...sealSecret(keys, ['event_message', areaId, id], key.toString('base64')) }
}

/** Throws `SecretUnreadable` when its key is not here, and `CannotDecrypt` when its bytes were changed. */
export function openMessage(keys: RuntimeKeys, areaId: string, { id, body, ciphertext, keyId }: Pick<EventMessageRow, 'id' | 'body' | 'ciphertext' | 'keyId'>): KeptMessage {
  const key = Buffer.from(openSecret(keys, ['event_message', areaId, id], { ciphertext, keyId }), 'base64')
  return JSON.parse(inflateRawSync(decrypt(key, aboutMessage(areaId, id), body)).toString('utf8')) as KeptMessage
}
