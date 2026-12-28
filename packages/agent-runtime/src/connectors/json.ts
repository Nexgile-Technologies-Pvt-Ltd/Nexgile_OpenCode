/** What came over the network: read with a limit, and without losing a digit. */
import type { Turns } from '../clock/index.ts'
import { isTooDeep } from '../content-checks/depth.ts'
import type { Json } from '../contracts/index.ts'
import { CallFailure } from './failure.ts'

/**
 * The value of a JSON text, or undefined. A number with more digits than JavaScript can hold becomes its text: `1234567890123456.78` would
 * silently be another amount. A value that goes too deep is none: nothing here could look into it.
 */
export function readJson(text: string): Json | undefined {
  const read = parsed(text)
  return isTooDeep(read) ? undefined : read
}

/** The same for a text that can have 10 MB. */
export async function readLargeJson(text: string, turns: Turns): Promise<Json | undefined> {
  await turns.rest()
  const read = parsed(text)
  await turns.rest()
  const isUsable = !isTooDeep(read)
  await turns.rest()
  return isUsable ? read : undefined
}

function parsed(text: string): Json | undefined {
  try {
    // with a function for each value, 10 MB take three times as long
    return (MAY_LOSE_DIGITS.test(text) ? JSON.parse(text, withAllDigits as (name: string, value: Json) => Json) : JSON.parse(text)) as Json
  } catch {
    return undefined
  }
}

/** A number of 15 signs or more, or one with a power, may stand here. Within a text, only one between two commas looks like it. */
const MAY_LOSE_DIGITS = /(?:^|[[:,])\s*-?(?:[\d.]{15}|\d[\d.]*e[+-]?\d)[\d.]*(?:e[+-]?\d+)?\s*(?:[\],}]|$)/i

const withAllDigits = (_name: string, value: Json, context?: { source?: string }): Json =>
  typeof value === 'number' && context?.source !== undefined && losesDigits(context.source, value) ? context.source : value

function losesDigits(source: string, value: number): boolean {
  if (source.length <= 15 && !/[eE]/.test(source)) return false
  return !Number.isFinite(value) || plain(source) !== plain(String(value))
}

/** The digits of a number without zeros at the ends, and where its point stands. */
function plain(text: string): string {
  const [, sign, whole, fraction = '', power = '0'] = /^(-?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(text)!
  const digits = `${whole}${fraction}`.replace(/^0+/, '')
  const bare = digits.replace(/0+$/, '')
  return bare === '' ? '0' : `${sign}${bare}e${Number(power) - fraction.length + digits.length - bare.length}`
}

interface TextOptions {
  maxBytes: number
  system: string
  /** What the system says about its signs. Without it, UTF-8. */
  charset?: string
}

/** The text of an answer in pieces, up to a limit. */
export async function* textOf(body: ReadableStream<Uint8Array> | null, { maxBytes, system, charset }: TextOptions): AsyncGenerator<string> {
  if (body === null) return
  const decoder = decoderOf(charset, system)
  let bytes = 0
  for await (const chunk of body) {
    bytes += chunk.length
    if (bytes > maxBytes) throw new CallFailure('unusable', 'too_large', `The answer of ${system} has more than ${Math.round(maxBytes / 1_000_000)} MB.`)
    yield decoder.decode(chunk, { stream: true })
  }
  yield decoder.decode()
}

interface BytesOptions {
  maxBytes: number
  system: string
  /** After each piece: whether what is there may be all that is needed. The rest is not fetched then. */
  isEnough?(bytes: number, chunk: Uint8Array): boolean
  /** Asked when it may be enough. False: it is not. Without it, it always is. */
  look?(bytes: Uint8Array): Promise<boolean>
  /** Told once, when more than so many bytes are there. */
  onLarge?: { bytes: number; tell(): void }
}

/** The bytes of an answer up to a limit, for a text whose character set stands within it. */
export async function bytesOf(body: ReadableStream<Uint8Array> | null, { maxBytes, system, isEnough, look, onLarge }: BytesOptions): Promise<Uint8Array> {
  if (body === null) return new Uint8Array()
  const chunks: Uint8Array[] = []
  let bytes = 0
  let isLarge = false
  for await (const chunk of body) {
    bytes += chunk.length
    if (bytes > maxBytes) throw new CallFailure('unusable', 'too_large', `The answer of ${system} has more than ${Math.round(maxBytes / 1_000_000)} MB.`)
    chunks.push(chunk)
    if (!isLarge && onLarge && bytes >= onLarge.bytes) {
      isLarge = true
      onLarge.tell()
    }
    if (isEnough?.(bytes, chunk) && (!look || (await look(Buffer.concat(chunks))))) break
  }
  return Buffer.concat(chunks)
}

function decoderOf(charset: string | undefined, system: string): TextDecoder {
  try {
    return new TextDecoder(charset as 'utf-8')
  } catch {
    throw new CallFailure('unusable', 'bad_answer', `The answer of ${system} is written with signs that are not known here.`)
  }
}
