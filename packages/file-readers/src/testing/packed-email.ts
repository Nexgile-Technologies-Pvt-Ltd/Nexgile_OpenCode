/** Made-up packages in which mail programs send an email: signed (S/MIME), and `winmail.dat` of Outlook. */

const bytesOf = (value: Uint8Array | string): Buffer => (typeof value === 'string' ? Buffer.from(value) : Buffer.from(value))

// ── signed (RFC 5652) ───────────────────────────────────────────────────────

function length(size: number): Buffer {
  if (size < 0x80) return Buffer.from([size])
  const digits = size.toString(16)
  const bytes = Buffer.from(digits.padStart(digits.length + (digits.length % 2), '0'), 'hex')
  return Buffer.concat([Buffer.from([0x80 | bytes.length]), bytes])
}
const node = (tag: number, ...parts: Buffer[]): Buffer => Buffer.concat([Buffer.from([tag]), length(parts.reduce((sum, part) => sum + part.length, 0)), ...parts])
/** Programs that do not know how long it will be write it so, and end it with two zeros. */
const open = (tag: number, ...parts: Buffer[]): Buffer => Buffer.concat([Buffer.from([tag, 0x80]), ...parts, Buffer.from([0, 0])])
const kind = (last: number): Buffer => node(0x06, Buffer.from(`2a864886f70d0107${last.toString(16).padStart(2, '0')}`, 'hex'))

/** `inPieces`: of so many bytes, each with a length of its own, and no length around them. `null`: the signature alone. */
export function signedPackage(content: Uint8Array | string | null, { inPieces = 0 } = {}): Uint8Array {
  const wrap = inPieces > 0 ? open : node
  const bytes = bytesOf(content ?? '')
  const pieces = inPieces > 0 ? Array.from({ length: Math.ceil(bytes.length / inPieces) }, (_, i) => node(0x04, bytes.subarray(i * inPieces, (i + 1) * inPieces))) : []
  const held = content === null ? [] : [wrap(0xa0, inPieces > 0 ? open(0x24, ...pieces) : node(0x04, bytes))]
  const signer = node(0x31, node(0x30, node(0x02, Buffer.from([1]))))
  return new Uint8Array(wrap(0x30, kind(2), wrap(0xa0, wrap(0x30, node(0x02, Buffer.from([1])), node(0x31), wrap(0x30, kind(1), ...held), signer))))
}
export const encryptedPackage = (): Uint8Array => new Uint8Array(node(0x30, kind(3), node(0xa0, node(0x30, node(0x02, Buffer.from([0])), node(0x04, Buffer.from('nothing to read'))))))

// ── winmail.dat (MS-OXTNEF) ─────────────────────────────────────────────────

type Property = [type: number, id: number, value: string | Uint8Array | number]
export interface MadeWinmail {
  text?: string
  html?: string
  /** As the oldest versions write the text, in the code page. */
  oldText?: string
  /** In Outlook's own format, as `packedRich` packs it. */
  rich?: Uint8Array | string
  /** Of Windows; the texts of old versions are in it. */
  page?: number
  files?: Array<{ title: string; longName?: string; type?: string; bytes: Uint8Array | string; isHidden?: boolean; isMessage?: boolean; /** By which its page names it. */ number?: string; /** Only the properties have the bytes. */ isInProperties?: boolean; /** Before which sign of the text it stands. */ place?: number }>
}

const [LONG, FLAG, UNICODE, BINARY, OBJECT] = [0x03, 0x0b, 0x1f, 0x102, 0x0d]
const u16 = (value: number): Buffer => Buffer.from([value & 0xff, value >> 8])
const u32 = (value: number): Buffer => Buffer.concat([u16(value & 0xffff), u16(value >>> 16)])
const padded = (bytes: Buffer): Buffer => Buffer.concat([bytes, Buffer.alloc((4 - (bytes.length % 4)) % 4)])

function properties(all: readonly Property[]): Buffer {
  const written = all.flatMap(([type, id, value]) => {
    // one with a name of its own, as meetings and programs of companies have them
    const head = [u16(type), u16(id), ...(id >= 0x8000 ? [Buffer.alloc(16, 7), u32(1), u32(10), padded(Buffer.from('owner', 'utf16le'))] : [])]
    if (typeof value === 'number') return [...head, type === FLAG ? padded(u16(value)) : u32(value)]
    const bytes = type === UNICODE ? Buffer.from(`${value as string}\0`, 'utf16le') : bytesOf(value)
    return [...head, u32(1), u32(bytes.length), padded(bytes)]
  })
  return Buffer.concat([u32(all.length), ...written])
}

/** Each letter of a code page as its byte, with a zero behind them. */
const inOneByte = (text: string): Buffer => Buffer.from([...Array.from(text, (letter) => letter.charCodeAt(0)), 0])

function attribute(level: 1 | 2, id: number, value: Buffer): Buffer {
  return Buffer.concat([Buffer.from([level]), u32(id), u32(value.length), value, u16(value.reduce((sum, byte) => (sum + byte) & 0xffff, 0))])
}

export function winmailFile({ text, html, oldText, rich, page = 1252, files = [] }: MadeWinmail): Uint8Array {
  const own: Property[] = [[LONG, 0x0e07, 1], [UNICODE, 0x8001, 'made-up']]
  if (text !== undefined) own.push([UNICODE, 0x1000, text])
  if (rich !== undefined) own.push([BINARY, 0x1009, rich])
  if (html !== undefined) own.push([BINARY, 0x1013, html])
  return new Uint8Array(
    Buffer.concat([
      u32(0x223e9f78),
      u16(1),
      attribute(1, 0x00089006, u32(0x00010000)),
      attribute(1, 0x00069007, Buffer.concat([u32(page), u32(0)])),
      ...(oldText === undefined ? [] : [attribute(1, 0x0002800c, inOneByte(oldText))]),
      attribute(1, 0x00069003, properties(own)),
      ...files.flatMap(({ title, longName, type, bytes, isHidden, isMessage, isInProperties, number, place = 0xffffffff }) => {
        const of: Property[] = [[LONG, 0x0e20, bytes.length]]
        if (longName !== undefined) of.push([UNICODE, 0x3707, longName])
        if (type !== undefined) of.push([UNICODE, 0x370e, type])
        if (number !== undefined) of.push([UNICODE, 0x3712, number])
        if (isHidden) of.push([FLAG, 0x7ffe, 1])
        if (isMessage) of.push([OBJECT, 0x3701, Buffer.concat([Buffer.from('0703020000000000c000000000000046', 'hex'), bytesOf(bytes)])])
        else if (isInProperties) of.push([BINARY, 0x3701, bytesOf(bytes)])
        return [
          attribute(2, 0x00069002, Buffer.concat([u16(1), u32(place), Buffer.alloc(8)])),
          attribute(2, 0x00018010, inOneByte(title)),
          ...(isMessage || isInProperties ? [] : [attribute(2, 0x0006800f, bytesOf(bytes))]),
          attribute(2, 0x00069005, properties(of)),
        ]
      }),
    ]),
  )
}
