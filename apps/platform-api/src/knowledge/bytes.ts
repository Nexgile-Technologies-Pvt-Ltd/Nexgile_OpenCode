/** The bytes of a stream, in memory. */
import { ExtractError } from './extractor.ts'

/** The whole stream, refused past `max` bytes (`too_large`). With its `size` known, a large file is in memory only once. */
export async function readAll(stream: ReadableStream<Uint8Array>, max: number, size = 0): Promise<Uint8Array> {
  let out = new Uint8Array(Math.min(size, max))
  let total = 0
  const reader = stream.getReader()
  for (;;) {
    const { value, done } = await reader.read()
    if (done) break
    if (total + value.byteLength > max) {
      await reader.cancel().catch(() => undefined)
      throw new ExtractError('too_large')
    }
    if (total + value.byteLength > out.length) {
      const larger = new Uint8Array(Math.min(max, Math.max(total + value.byteLength, 2 * out.length)))
      larger.set(out.subarray(0, total))
      out = larger
    }
    out.set(value, total)
    total += value.byteLength
  }
  return total === out.length ? out : out.slice(0, total)
}
