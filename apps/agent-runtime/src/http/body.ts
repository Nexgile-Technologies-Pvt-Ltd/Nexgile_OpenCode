/** Reads the body of a request, no more than was allowed. */
import { HttpError } from './errors.ts'

export const MAX_BODY = 1024 * 1024

export async function readBody(request: Request, max: number): Promise<Uint8Array> {
  const tooLarge = () => new HttpError('too_large', `The request is larger than ${max} bytes.`)
  if (Number(request.headers.get('content-length') ?? 0) > max) throw tooLarge()
  const chunks: Uint8Array[] = []
  let size = 0
  // the length can be missing or wrong, so the bytes are counted too
  for await (const chunk of request.body ?? []) {
    size += chunk.byteLength
    if (size > max) throw tooLarge()
    chunks.push(chunk)
  }
  return new Uint8Array(Buffer.concat(chunks, size))
}

/** The bytes of a file that a route takes as they are. */
export async function readFile(request: Request, { type, max }: { type: string; max: number }): Promise<Uint8Array> {
  if ((request.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase() !== type) throw new HttpError('wrong_type', `Send the file itself as ${type}.`)
  return readBody(request, max)
}

export async function readJson(request: Request, max: number): Promise<unknown> {
  // a form of another site cannot send this type, so the check is also a wall against it
  if (!/^application\/json\s*(?:;|$)/i.test(request.headers.get('content-type') ?? '')) throw new HttpError('wrong_type', 'Send the body as application/json.')
  const bytes = await readBody(request, max)
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
  } catch {
    throw new HttpError('bad_request', 'The body is not JSON in UTF-8.')
  }
}
