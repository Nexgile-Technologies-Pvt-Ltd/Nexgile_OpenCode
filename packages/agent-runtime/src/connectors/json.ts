/** What came over the network: read with a limit, and without losing a digit. */
import { isTooDeep } from '../content-checks/depth.ts'
import type { Json } from '../contracts/index.ts'
import { CallFailure } from './failure.ts'

/**
 * The value of a JSON text, or undefined. A number with more digits than JavaScript can hold becomes its text: `1234567890123456.78` would
 * silently be another amount. A value that goes too deep is none: nothing here could look into it.
 */
export function readJson(text: string): Json | undefined {
  try {
    const read = JSON.parse(text, function (_name, value: Json, context?: { source?: string }) {
      return typeof value === 'number' && context?.source !== undefined && losesDigits(context.source, value) ? context.source : value
    } as (name: string, value: Json) => Json) as Json
    return isTooDeep(read) ? undefined : read
  } catch {
    return undefined
  }
}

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

function decoderOf(charset: string | undefined, system: string): TextDecoder {
  try {
    return new TextDecoder(charset as 'utf-8')
  } catch {
    throw new CallFailure('unusable', 'bad_answer', `The answer of ${system} is written with signs that are not known here.`)
  }
}
