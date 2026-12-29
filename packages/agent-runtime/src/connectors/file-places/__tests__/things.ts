/** What the tests of files in ServiceNow, SharePoint and over SFTP share: a file, what an attempt has written down, and calls. */
import { createHash } from 'node:crypto'
import type { CallMemory, JsonObject, SentFile, ToolCall, ToolOutcome } from '../../../contracts/index.ts'

export const ID = 'file-018f0000-0000-7000-8000-0000000000f1'
export const sha256 = (bytes: Uint8Array | string): string => createHash('sha256').update(bytes).digest('hex')
/** Every byte that there is: whatever reads it as a text breaks it. */
export const bytesOf = (length: number, seed = 0): Uint8Array => Uint8Array.from({ length }, (_, at) => (at * 7 + (at >> 8) + seed) % 256)
export const BYTES = bytesOf(70_001)

/** A file of a case. It comes in parts whose size fits nothing. */
export const sent = (bytes: Uint8Array = BYTES, more: Partial<SentFile> = {}, inOne = 9_999): SentFile => ({
  id: ID, name: 'Bild 1 – ü.png', mediaType: 'image/png', size: bytes.length, digest: sha256(bytes),
  async *read() { for (let at = 0; at < bytes.length; at += inOne) yield bytes.subarray(at, at + inOne) }, ...more,
})
export const given = (file: SentFile = sent()): Pick<ToolCall, 'files'> => ({ files: new Map([[file.id, file]]) })

export function memory(known: JsonObject | null = null): CallMemory & { written: JsonObject[] } {
  const written: JsonObject[] = []
  return { written, known, write: async (value) => void written.push(value) }
}

export function done(outcome: ToolOutcome): Extract<ToolOutcome, { kind: 'done' }> & { output: JsonObject } {
  if (outcome.kind !== 'done') throw new Error(`It should be done: ${JSON.stringify(outcome)}`)
  return outcome as Extract<ToolOutcome, { kind: 'done' }> & { output: JsonObject }
}
/** The name over there, whether it is new, and the notes. */
export async function named(outcome: Promise<ToolOutcome>): Promise<readonly [name: unknown, isNew: unknown, notes: readonly string[]]> {
  const { output, notes } = done(await outcome)
  return [output.name, output.is_new, notes]
}
