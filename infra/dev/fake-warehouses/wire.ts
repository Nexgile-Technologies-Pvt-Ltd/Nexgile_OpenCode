/**
 * The messages of PostgreSQL's own protocol, which Redshift speaks too: https://www.postgresql.org/docs/current/protocol-message-formats.html
 * (read on 28 December 2026). One byte for the kind, four for the length, and then what it says.
 */
export interface Message {
  /** Empty for the first one of a connection, which has no kind. */
  kind: string
  body: Buffer
}

/** Cuts what comes over a line into messages, whatever parts it comes in. */
export class Messages {
  private rest: Buffer[] = []
  private held = 0
  private needs = 0

  /** `isNew`: nobody has said yet who comes, and such a message has no kind. */
  constructor(public isNew = false) {}

  *take(data: Uint8Array): Generator<Message> {
    this.rest.push(Buffer.from(data.buffer, data.byteOffset, data.byteLength))
    this.held += data.byteLength
    // a large answer comes in thousands of parts, which are put together only when a message is whole
    if (this.held < this.needs) return
    let all = Buffer.concat(this.rest)
    for (;;) {
      const at = this.isNew ? 0 : 1
      if (all.length < at + 4) break
      const length = at + all.readInt32BE(at)
      if (all.length < length) {
        this.needs = length
        break
      }
      this.needs = 0
      const message = { kind: at === 0 ? '' : String.fromCharCode(all[0]!), body: all.subarray(at + 4, length) }
      all = all.subarray(length)
      yield message
    }
    this.rest = [all]
    this.held = all.length
  }
}

export function messageOf(kind: string, ...parts: Array<string | number | Buffer>): Buffer {
  const body = Buffer.concat(parts.map((part) => (typeof part === 'string' ? Buffer.from(`${part}\0`) : typeof part === 'number' ? int32(part) : part)))
  return Buffer.concat([Buffer.from(kind, 'latin1'), int32(body.length + 4), body])
}
export function int32(value: number): Buffer {
  const bytes = Buffer.alloc(4)
  bytes.writeInt32BE(value)
  return bytes
}

/** A text that ends with a zero byte, and where the next thing begins. */
export function textAt(body: Buffer, at: number): [text: string, next: number] {
  const end = body.indexOf(0, at)
  return [body.toString('utf8', at, end), end + 1]
}

/** What went wrong, by the letters of its parts: `C` the code, `M` the words. */
export function partsOfError(body: Buffer): Map<string, string> {
  const parts = new Map<string, string>()
  for (let at = 0; body[at] !== 0 && at < body.length; ) {
    const [text, next] = textAt(body, at + 1)
    parts.set(String.fromCharCode(body[at]!), text)
    at = next
  }
  return parts
}
export const errorOf = (code: string, message: string, severity = 'ERROR'): Buffer =>
  messageOf('E', Buffer.concat([...Object.entries({ S: severity, C: code, M: message })].map(([letter, text]) => Buffer.from(`${letter}${text}\0`)).concat(Buffer.from([0]))))

export interface FieldAt {
  type: number
  /** Where the number of the type stands in the message. */
  at: number
}
/** The columns of an answer. */
export function fieldsOfAnswer(body: Buffer): FieldAt[] {
  const fields: FieldAt[] = []
  for (let at = 2, left = body.readInt16BE(0); left > 0; left--) {
    const [, next] = textAt(body, at)
    fields.push({ type: body.readInt32BE(next + 6), at: next + 6 })
    at = next + 18
  }
  return fields
}
/** The values of a row as bytes, or of what stands beside a statement. */
export function valuesAt(body: Buffer, at: number): Array<Buffer | null> {
  const values: Array<Buffer | null> = []
  let next = at + 2
  for (let left = body.readInt16BE(at); left > 0; left--) {
    const length = body.readInt32BE(next)
    next += 4
    values.push(length === -1 ? null : body.subarray(next, next + length))
    if (length > 0) next += length
  }
  return values
}
export function rowOf(values: ReadonlyArray<Buffer | null>): Buffer {
  const count = Buffer.alloc(2)
  count.writeInt16BE(values.length)
  return messageOf('D', Buffer.concat([count, ...values.flatMap((value) => (value === null ? [int32(-1)] : [int32(value.length), value]))]))
}
/** The values that a client binds, which stand behind the names of the two and the forms. */
export function boundValues(body: Buffer): { statement: string; values: Array<string | null> } {
  const [, afterPortal] = textAt(body, 0)
  const [statement, afterName] = textAt(body, afterPortal)
  const forms = body.readInt16BE(afterName)
  return { statement, values: valuesAt(body, afterName + 2 + forms * 2).map((value) => value?.toString('utf8') ?? null) }
}
