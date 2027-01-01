/**
 * A file that comes with an answer (docs/agents/files.md#files-that-go-to-a-system-and-that-come-from-one). A small one lies in the memory, and a
 * larger one goes to the gateway part by part, while it still comes.
 */
import { createHash } from 'node:crypto'
import type { CameAlong, Json, ToolCall } from '../contracts/index.ts'
import type { DataSchema } from '@nexgile/agent-spec/schema'
import { mostOf } from '../files/in-input.ts'
import { mostFor, USUAL_MOST_OF_AN_AREA } from '../files/rules.ts'
import { CallFailure } from './failure.ts'

/** Up to here a file may lie in the memory. */
const SMALL_BYTES = 1024 * 1024

export interface ComingBytes {
  name: string | null
  mediaType: string | null
  /** Null: the system does not say how large it is. */
  size: number | null
  bytes: AsyncIterable<Uint8Array>
}

export interface Arrived {
  file: CameAlong
  size: number
  /** In hexadecimal digits. */
  sha256: string
}

/** Null: nothing came at all. `most`: what the package takes. */
export async function arriving({ name, mediaType, size: said, bytes }: ComingBytes, { most, system, takeFile }: { most: number; system: string; takeFile?: ToolCall['takeFile'] }): Promise<Arrived | null> {
  const tooLarge = (): CallFailure => new CallFailure('unusable', 'too_large', `The file of ${system} has more than the ${mostOf(most)} that are taken here ("max_bytes" of the package, and the limit of the area).`)
  if (said !== null && said > most) throw tooLarge()
  const digest = createHash('sha256')
  let size = 0
  const counted = (async function* () {
    for await (const part of bytes) {
      size += part.length
      if (size > most) throw tooLarge()
      digest.update(part)
      yield part
    }
  })()
  const first: Uint8Array[] = []
  let isAll = true
  for (let next = await counted.next(); !next.done; next = await counted.next()) {
    first.push(next.value)
    if (takeFile && size > SMALL_BYTES) {
      isAll = false
      break
    }
  }
  if (size === 0) return null
  const about = { name, mediaType }
  if (isAll) return whole({ ...about, bytes: new Uint8Array(Buffer.concat(first)) }, size)
  const taken = await takeFile!(about, (async function* () {
    yield* first
    first.length = 0
    yield* counted
  })(), said ?? most)
  if ('why' in taken) throw new CallFailure('unusable', 'file_not_kept', `The file of ${system} was not taken. ${taken.why}`)
  return whole(taken, size)

  function whole(file: CameAlong, bytes: number): Arrived {
    return { file, size: bytes, sha256: digest.digest('hex') }
  }
}

/** Where a call puts the one file that it gives: the output itself, or its field "file". Null: the package names none. `ofArea`: the largest file that the area takes. */
export function placeOfOneFile(schema: DataSchema | null, ofArea = USUAL_MOST_OF_AN_AREA): { inObject: boolean; types: string[] | undefined; most: number } | null {
  const own = schema?.type === 'object' ? schema.properties.file : schema
  return own?.type === 'string' && own.format === 'file' ? { inObject: schema!.type === 'object', types: own.types, most: mostFor(own.max_bytes, ofArea) } : null
}

/** What a call answers that gives one file: the file alone, or with what is known about it. */
export function answerWithFile(place: { inObject: boolean }, { file: { name, mediaType }, size, sha256 }: Arrived, at: string, more: Record<string, Json> = {}): Json {
  return place.inObject ? { file: at, ...(name !== null && { name }), ...(mediaType !== null && { type: mediaType.split(';')[0]!.trim() }), size, sha256, ...more } : at
}
