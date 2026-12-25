/**
 * DSSE 1.0.2, an open format for signed files (https://github.com/secure-systems-lab/dsse): the statement, its kind, and signatures over
 * both. The bytes that were checked are the bytes that are read afterwards.
 */
import { z } from 'zod'
import { bytesOf, fromBase64, join, textOf, toBase64 } from './bytes.ts'

export interface Envelope {
  type: string
  body: Uint8Array
  signatures: { keyid: string; signature: Uint8Array }[]
}

/** What a signature covers: `"DSSEv1" SP LEN(type) SP type SP LEN(body) SP body`. */
export const signedBytes = (type: string, body: Uint8Array): Uint8Array => join([bytesOf(`DSSEv1 ${bytesOf(type).length} ${type} ${body.length} `), body])

// Fields that nobody knows are left alone, as the format asks for. None of them is read.
const EnvelopeSchema = z.object({ payloadType: z.string(), payload: z.string(), signatures: z.array(z.object({ keyid: z.string().optional(), sig: z.string() })) })

/** An envelope from its JSON, or null. Nothing in it is checked yet. */
export function readEnvelope(bytes: Uint8Array): Envelope | null {
  let value: unknown
  try {
    value = JSON.parse(textOf(bytes) ?? '')
  } catch {
    return null
  }
  const read = EnvelopeSchema.safeParse(value)
  const body = read.success ? fromBase64(read.data.payload) : null
  if (!read.success || !body) return null
  // A signature that cannot be read is one that does not fit
  return { type: read.data.payloadType, body, signatures: read.data.signatures.map(({ keyid = '', sig }) => ({ keyid, signature: fromBase64(sig) ?? new Uint8Array(0) })) }
}

export const writeEnvelope = ({ type, body, signatures }: Envelope): Uint8Array =>
  bytesOf(`${JSON.stringify({ payload: toBase64(body), payloadType: type, signatures: signatures.map(({ keyid, signature }) => ({ keyid, sig: toBase64(signature) })) }, null, 2)}\n`)
