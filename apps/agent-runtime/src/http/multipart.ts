/**
 * Reads a form with files (`multipart/form-data`, RFC 7578 and RFC 2046) piece by piece while it comes in, so that a large file in it is never
 * whole in the memory.
 */
import { HttpError } from './errors.ts'

export interface FormPart {
  /** Of the field. */
  name: string
  /** Null: a field without a file. */
  fileName: string | null
  type: string | null
  /** What of it nobody has read is passed over when the next part is asked for. */
  bytes: AsyncIterable<Uint8Array>
}

/** Of the lines in front of a part. */
const MOST_OF_HEAD = 16 * 1024
const CRLF = Buffer.from('\r\n')
const END_OF_HEAD = Buffer.from('\r\n\r\n')

const broken = (what: string): HttpError => new HttpError('bad_request', `The form cannot be read: ${what}.`, { reason: 'form_broken' })

/** The line between the parts, from the `Content-Type` of a request. */
export function boundaryOf(contentType: string | null): string {
  const [, quoted, plain] = /;\s*boundary=(?:"([^"]+)"|([^\s;"]+))/i.exec(contentType ?? '') ?? []
  const boundary = quoted ?? plain
  if (boundary === undefined || boundary.length > 70 || /[^\x20-\x7e]/.test(boundary)) throw broken('its Content-Type names no boundary')
  return boundary
}

export async function* partsOfForm(source: AsyncIterable<Uint8Array>, boundary: string): AsyncGenerator<FormPart, void> {
  const input = source[Symbol.asyncIterator]()
  // the first boundary may stand at the very beginning, without a line in front of it
  let held: Buffer = Buffer.from(CRLF)
  const line = Buffer.from(`\r\n--${boundary}`)

  const more = async (): Promise<void> => {
    const next = await input.next()
    if (next.done) throw broken('it ends in the middle')
    held = held.length === 0 ? Buffer.from(next.value.buffer, next.value.byteOffset, next.value.byteLength) : Buffer.concat([held, next.value])
  }
  /** What stands in front of `mark`, which is cut off too. */
  const upTo = async (mark: Buffer, most: number, what: string): Promise<Buffer> => {
    for (let from = 0; ; ) {
      const at = held.indexOf(mark, from)
      if (at > most || (at < 0 && held.length > most + mark.length)) throw broken(`${what} is too long`)
      if (at >= 0) {
        const before = held.subarray(0, at)
        held = held.subarray(at + mark.length)
        return before
      }
      from = Math.max(0, held.length - mark.length + 1)
      await more()
    }
  }
  /** The bytes in front of the next boundary, and the boundary is gone. */
  async function* content(): AsyncGenerator<Uint8Array, void> {
    for (;;) {
      const at = held.indexOf(line)
      if (at >= 0) {
        const before = held.subarray(0, at)
        held = held.subarray(at + line.length)
        if (before.length > 0) yield before
        return
      }
      // the beginning of a boundary can stand at the end
      const sure = held.length - line.length + 1
      if (sure > 0) {
        const before = held.subarray(0, sure)
        held = held.subarray(sure)
        yield before
      }
      await more()
    }
  }

  try {
    for await (const _ of content()) {
      // whatever stands in front of the first boundary is for nobody
    }
    for (;;) {
      while (held.length < 2) await more()
      if (held[0] === 0x2d && held[1] === 0x2d) {
        // and so is what comes behind the last one, but the connection is read to its end
        for (let next = await input.next(); !next.done; next = await input.next());
        return
      }
      // only spaces may stand behind a boundary. Something else there means that it was none
      if ((await upTo(CRLF, 200, 'the line between two parts')).some((sign) => sign !== 0x20 && sign !== 0x09)) throw broken('the line between two parts has something behind it')
      while (held.length < 2) await more()
      if (held.subarray(0, 2).equals(CRLF)) throw broken('a part has no name')
      const head = await upTo(END_OF_HEAD, MOST_OF_HEAD, 'the beginning of a part')
      const bytes = content()
      // without a way to end it: a reader that stops in the middle leaves the rest to the line below
      yield { ...readHead(head), bytes: { [Symbol.asyncIterator]: () => ({ next: () => bytes.next() }) } }
      while (!(await bytes.next()).done);
    }
  } finally {
    await input.return?.()
  }
}

function readHead(head: Buffer): Omit<FormPart, 'bytes'> {
  let text: string
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(head)
  } catch {
    throw broken('the name of a field or of a file is not in UTF-8')
  }
  const lines = new Map(text.split('\r\n').flatMap((one): Array<[string, string]> => {
    const at = one.indexOf(':')
    return at < 0 ? [] : [[one.slice(0, at).trim().toLowerCase(), one.slice(at + 1).trim()]]
  }))
  const disposition = lines.get('content-disposition') ?? ''
  const name = /^form-data\b/i.test(disposition) ? parameter(disposition, 'name') : null
  if (name === null) throw broken('a part has no name')
  if (/^(?!(?:7bit|8bit|binary)$)/i.test(lines.get('content-transfer-encoding') ?? 'binary')) throw broken('a part is packed with "Content-Transfer-Encoding". Send its bytes as they are')
  return { name, fileName: parameter(disposition, 'filename'), type: lines.get('content-type') ?? null }
}

/** Browsers write a quote in a name as `%22`, and other programs as `\"`. */
function parameter(disposition: string, name: string): string | null {
  const [, quoted, plain] = new RegExp(`;\\s*${name}=(?:"((?:[^"\\\\]|\\\\.)*)"|([^\\s;"]+))`, 'i').exec(disposition) ?? []
  const value = quoted?.replace(/\\(["\\])/g, '$1') ?? plain
  return value === undefined ? null : value.replace(/%22|%0D|%0A/gi, (sign) => decodeURIComponent(sign))
}
