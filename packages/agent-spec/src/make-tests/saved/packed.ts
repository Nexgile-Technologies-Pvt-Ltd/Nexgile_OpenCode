/**
 * The whole case in the last cells of its row (EVA-6), beside those that people read and change: a table has no types, a spreadsheet writes amounts and days in its own way, and nobody would know any more what a case was.
 * Only signs that every character set has, never longer than a spreadsheet takes, and never a number, a day or a formula.
 */
import { LONGEST_CELL } from './cells.ts'

export const DATA_COLUMN = 'nexgile_data_'
/** In front of a cell that goes on, and of one that is packed. */
const GOES_ON = '~'
const PACKED = 'gz:'
/** Bytes of one case. A test has at most 1 MiB, beside what else is known of its run. */
const LARGEST_CASE = 16 * 1024 * 1024
/** Cells for one case. */
const MOST_CELLS = 60

const onlyAscii = (text: string): string => text.replace(/[\u007f-\uffff]/g, (sign) => `\\u${sign.charCodeAt(0).toString(16).padStart(4, '0')}`)

async function through(bytes: Uint8Array, stream: CompressionStream | DecompressionStream, largest = Infinity): Promise<Uint8Array | null> {
  const writer = stream.writable.getWriter()
  // what is wrong with the bytes is said where they are read
  void writer.write(bytes as Uint8Array<ArrayBuffer>).catch(() => undefined)
  void writer.close().catch(() => undefined)
  const [parts, reader] = [[] as Uint8Array[], stream.readable.getReader()]
  let all = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    all += value.length
    if (all > largest) {
      await reader.cancel()
      return null
    }
    parts.push(value)
  }
  const whole = new Uint8Array(all)
  let at = 0
  for (const part of parts) {
    whole.set(part, at)
    at += part.length
  }
  return whole
}
export const packed = async (bytes: Uint8Array): Promise<Uint8Array> => (await through(bytes, new CompressionStream('gzip')))!
/** Null when it is no packed text, or a larger one. */
export async function unpacked(bytes: Uint8Array, largest: number): Promise<Uint8Array | null> {
  try {
    return await through(bytes, new DecompressionStream('gzip'), largest)
  } catch {
    return null
  }
}

/** Null when the case is too large for a table. */
export async function cellsOfData(value: unknown): Promise<string[] | null> {
  const text = onlyAscii(JSON.stringify(value))
  if (text.length <= LONGEST_CELL) return [text]
  const small = `${PACKED}${(await packed(new TextEncoder().encode(JSON.stringify(value)))).toBase64()}`
  const cells = [small.slice(0, LONGEST_CELL)]
  for (let at = LONGEST_CELL; at < small.length; at += LONGEST_CELL - 1) cells.push(`${GOES_ON}${small.slice(at, at + LONGEST_CELL - 1)}`)
  return cells.length > MOST_CELLS ? null : cells
}

/** Null when a cell is missing or was changed. */
export async function dataOfCells(cells: readonly string[]): Promise<unknown> {
  const [first = '', ...more] = cells.map((cell) => cell.trim()).filter((cell) => cell !== '')
  if (more.some((cell) => !cell.startsWith(GOES_ON))) return null
  const text = first + more.map((cell) => cell.slice(GOES_ON.length)).join('')
  try {
    if (!text.startsWith(PACKED)) return JSON.parse(text)
    const whole = await unpacked(Uint8Array.fromBase64(text.slice(PACKED.length)), LARGEST_CASE)
    return whole && JSON.parse(new TextDecoder().decode(whole))
  } catch {
    return null
  }
}
