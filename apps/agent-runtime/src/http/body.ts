/** Reads the body of a request, no more than was allowed. */
import { MOST_OF_A_START } from '@nexgile/agent-runtime/files'
import { giveBack, joined } from '@nexgile/agent-runtime/bytes'
import { AtOnce } from '@nexgile/agent-runtime/clock'
import { parseJson } from '@nexgile/agent-spec/json-text'
import { HttpError } from './errors.ts'

export const MAX_BODY = 1024 * 1024

/**
 * Larger ones are releases, files, and what the functions of action workers give. So many of them come in at the same time, and the others
 * wait on their connection. As JSON, one takes ten times its size while it is read and worked on, so fewer of those are at work.
 */
const [coming, atWork] = [new AtOnce(12), new AtOnce(3)]
/** The places that a request has taken. Whoever answers it gives them back. */
export type Places = Array<() => void>

/** Whether it may be larger than nearly all others. The length can be missing. */
/** The largest request of all: a form with the files of one start. A server gives it to Bun, which answers a longer one by itself and without a word. */
export const MOST_OF_ANY_BODY = MOST_OF_A_START + 20 * 1024 * 1024
const isLarge = (request: Request, max: number): boolean => max > MAX_BODY && !(Number(request.headers.get('content-length') ?? NaN) <= MAX_BODY)

const lineBroken = (): HttpError => new HttpError('bad_request', 'The connection ended before all bytes were here.', { reason: 'line_broken' })

export async function readBody(request: Request, max: number, places: Places): Promise<Uint8Array> {
  const tooLarge = () => new HttpError('too_large', `The request is larger than ${max} bytes.`)
  if (Number(request.headers.get('content-length') ?? 0) > max) throw tooLarge()
  if (isLarge(request, max)) places.push(await coming.turn())
  const chunks: Uint8Array[] = []
  let size = 0
  // the length can be missing or wrong, so the bytes are counted too
  try {
    for await (const chunk of request.body ?? []) {
      size += chunk.byteLength
      if (size > max) throw tooLarge()
      chunks.push(chunk)
    }
  } catch (err) {
    // a telephone that loses its network in the middle is no mistake of ours, and nobody has to look after it
    throw err instanceof HttpError ? err : lineBroken()
  }
  return joined(chunks)
}

function assertType(request: Request, type: string | readonly string[]): void {
  const types = [type].flat()
  if (!types.includes((request.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase())) throw new HttpError('wrong_type', `Send the body as ${types.join(' or ')}.`)
}

/** The bytes of a file that a route takes as they are. `type` null: of any type, and the route looks at it. */
export async function readFile(request: Request, { type, max }: { type: string | readonly string[] | null; max: number }, places: Places): Promise<Uint8Array> {
  if (type !== null) assertType(request, type)
  return readBody(request, max, places)
}

/** A sender that is slower than this gives its place to somebody else until its next bytes are here. */
const SLOW_MS = 1000

/** The same, piece by piece. Whoever reads them sees an error when the connection ends before the last one. A piece is there until the next one is asked for. */
export function readPieces(request: Request, { type, max }: { type: string; max: number }, places: Places): AsyncIterable<Uint8Array> {
  // nothing has no type
  if (request.body) assertType(request, type)
  const tooLarge = () => new HttpError('too_large', `The request is larger than ${max} bytes.`)
  if (Number(request.headers.get('content-length') ?? 0) > max) throw tooLarge()
  const needsPlace = isLarge(request, max)
  return {
    async *[Symbol.asyncIterator]() {
      const reader = request.body?.getReader()
      if (!reader) return
      let end: (() => void) | null = null
      const leave = () => {
        end?.()
        end = null
      }
      places.push(leave)
      try {
        for (let size = 0; ; ) {
          if (needsPlace) end ??= await coming.turn()
          const slow = setTimeout(leave, SLOW_MS)
          const piece = await reader.read().catch(() => {
            throw lineBroken()
          }).finally(() => clearTimeout(slow))
          if (piece.done) return
          size += piece.value.byteLength
          // the length can be missing or wrong
          if (size > max) throw tooLarge()
          yield piece.value
          giveBack(piece.value)
        }
      } finally {
        leave()
        await reader.cancel().catch(() => {})
      }
    },
  }
}

export async function readJson(request: Request, max: number, places: Places, types: readonly string[] = ['application/json'], long = (digits: string, _name: string): unknown => digits): Promise<unknown> {
  // a form of another site cannot send this type, so the check is also a wall against it
  assertType(request, types)
  const bytes = await readBody(request, max, places)
  if (isLarge(request, max)) places.push(await atWork.turn())
  try {
    return parseJson(new TextDecoder('utf-8', { fatal: true }).decode(bytes), long)
  } catch {
    throw new HttpError('bad_request', 'The body is not JSON in UTF-8.')
  }
}
