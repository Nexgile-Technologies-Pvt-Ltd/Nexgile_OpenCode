/** The bytes of a file as a system wants them: whole, or in parts of one size. */
import { BadInput } from '../calls/fill.ts'
import type { AppFile } from './index.ts'

/** All of it at once. `most`: what this system takes. */
export async function wholeOf(file: Pick<AppFile, 'name' | 'size' | 'read'>, most: number): Promise<Uint8Array> {
  if (file.size > most) throw new BadInput(`"${file.name}" has ${inMegabytes(file.size)}, and more than ${inMegabytes(most)} cannot go there.`)
  const all = new Uint8Array(file.size)
  let at = 0
  for await (const part of file.read()) {
    all.set(part, at)
    at += part.length
  }
  return all
}

/** One part after the other, each of `size` bytes, and the last one with what is left. A file without anything in it has one empty part. */
export async function* inParts(file: Pick<AppFile, 'size' | 'read'>, size: number): AsyncGenerator<{ from: number; data: Uint8Array }> {
  let part = new Uint8Array(Math.min(size, file.size))
  let filled = 0
  let from = 0
  for await (const bytes of file.read()) {
    for (let at = 0; at < bytes.length; ) {
      const took = Math.min(part.length - filled, bytes.length - at)
      part.set(bytes.subarray(at, at + took), filled)
      filled += took
      at += took
      if (filled < part.length) continue
      yield { from, data: part }
      from += filled
      filled = 0
      part = new Uint8Array(Math.min(size, file.size - from))
      if (part.length === 0) return
    }
  }
  if (from === 0 && filled === 0) yield { from, data: part }
}

const inMegabytes = (bytes: number): string => `${Math.ceil(bytes / 100_000) / 10} MB`
