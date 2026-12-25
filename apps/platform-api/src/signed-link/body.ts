/** The body of a signed request: read whole, compared with what was signed, and only then looked at. */
import type { z } from 'zod'
import { ApiError } from '../http/errors.ts'
import { isBody } from './signatures.ts'

/** `wrongBody`: what is thrown when the body is not the one that was signed. */
export async function signedBytes(stream: ReadableStream<Uint8Array> | undefined, digest: string, wrongBody: () => Error): Promise<Uint8Array> {
  const bytes = new Uint8Array(await new Response(stream ?? null).arrayBuffer())
  if (!isBody(bytes, digest)) throw wrongBody()
  return bytes
}

/** The JSON of this shape in the bytes. */
export function readJson<T extends z.ZodType>(bytes: Uint8Array, shape: T): z.output<T> {
  let value: unknown
  try {
    value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
  } catch {
    throw new ApiError('bad_request', 'The body is not JSON.')
  }
  const read = shape.safeParse(value)
  // which field, and never what was in it: an answer can hold names of documents or people
  if (!read.success) throw new ApiError('validation_failed', undefined, { details: read.error.issues.slice(0, 5).map((issue) => ({ path: issue.path.join('.').slice(0, 200), message: issue.code })) })
  return read.data
}
