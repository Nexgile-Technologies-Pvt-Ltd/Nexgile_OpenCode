/** Made-up rich text as Outlook keeps it in a `.msg` file and in `winmail.dat`. */
import { unpackRich } from '../rich-text-packed.ts'

/** The sum of 32 bits that stands in front of a packed text. */
function sumOf(bytes: Uint8Array): number {
  let sum = 0
  for (const byte of bytes) {
    sum ^= byte
    for (let bit = 0; bit < 8; bit++) sum = sum & 1 ? (sum >>> 1) ^ 0xedb88320 : sum >>> 1
  }
  return sum >>> 0
}

const bytesOf = (rich: string): Buffer => Buffer.from(rich, 'latin1')
function withHead(kind: number, length: number, packed: Buffer, sum: number): Uint8Array {
  const head = Buffer.alloc(16)
  ;[packed.length + 12, length, kind, sum].forEach((value, at) => head.writeUInt32LE(value, at * 4))
  return new Uint8Array(Buffer.concat([head, packed]))
}

const RING = 4096
/** The words that stand in the ring before the first sign comes; the reader itself gives them, and the examples of the specification hold them in the tests. */
function before(): Buffer {
  // 207 signs: twelve times 17, and three
  const places = Buffer.concat([...Array.from({ length: 12 }, (_, at) => Buffer.from([((at * 17) >> 4) & 0xff, (((at * 17) & 0xf) << 4) | 0xf])), Buffer.from([204 >> 4, ((204 & 0xf) << 4) | 1])])
  const all = Buffer.concat([Buffer.from([0xff]), places.subarray(0, 16), Buffer.from([0xff]), places.subarray(16)])
  return Buffer.from(unpackRich(withHead(0x75465a4c, 207, all, 0))!.bytes)
}

/** Packed as Outlook does it: a word that came before is said by its place. */
export function packedRich(rich: string): Uint8Array {
  const own = bytesOf(rich)
  const begin = before()
  const all = Buffer.concat([begin, own])
  const out: number[] = []
  let [at, how, bits] = [begin.length, -1, 8]
  const next = (isPlace: boolean): void => {
    if (bits === 8) {
      how = out.push(0) - 1
      bits = 0
    }
    if (isPlace) out[how]! |= 1 << bits
    bits++
  }
  while (at < all.length) {
    let [length, from] = [0, 0]
    for (let size = 17; size >= 2 && length === 0; size--) {
      if (at + size > all.length) continue
      const found = all.subarray(Math.max(0, at - RING + 32), at).lastIndexOf(all.subarray(at, at + size))
      if (found >= 0) [length, from] = [size, found + Math.max(0, at - RING + 32)]
    }
    next(length > 0)
    if (length > 0) {
      const place = ((from & (RING - 1)) << 4) | (length - 2)
      out.push(place >> 8, place & 0xff)
      at += length
    } else out.push(all[at++]!)
  }
  next(true)
  const end = (at & (RING - 1)) << 4
  out.push(end >> 8, end & 0xff)
  const packed = Buffer.from(out)
  return withHead(0x75465a4c, own.length, packed, sumOf(packed))
}

/** As it is, which is allowed too. */
export const unpackedRich = (rich: string): Uint8Array => withHead(0x414c454d, rich.length, bytesOf(rich), 0)

/** Letters as rich text has them: in the code page 1252 or by their number, with a question mark for old programs. */
export const inRich = (text: string): string =>
  text.replace(/[\\{}]/g, '\\$&').replace(/\r?\n/g, '\\par ').replace(/\t/g, '\\tab ').replace(/[^\x20-\x7e]/g, (sign) => (sign >= '\u00a0' && sign <= '\u00ff' ? `\\'${sign.charCodeAt(0).toString(16)}` : `\\u${(sign.charCodeAt(0) << 16) >> 16}?`))

/**
 * A page in the rich text that Outlook makes of it: each tag in a group of its own, the words between them, and for programs without pages the same once more in
 * their own way.
 */
export function wrappedPage(html: string): string {
  const parts = html.split(/(<!--[\s\S]*?-->|<[^>]*>|&[#\w]+;)/).map((part, at) => {
    if (part === '') return ''
    if (at % 2 === 0) return inRich(part)
    if (part.startsWith('&')) return `{\\*\\htmltag84 ${part}}\\htmlrtf ~\\htmlrtf0 `
    if (/^<b>$/i.test(part)) return `\r\n{\\*\\htmltag84 ${part}}\\htmlrtf {\\b \\htmlrtf0 `
    if (/^<\/b>$/i.test(part)) return `\r\n{\\*\\htmltag92 ${part}}\\htmlrtf }\\htmlrtf0 `
    if (/^<\/(?:p|div|tr)>$/i.test(part)) return `\\htmlrtf\\par\\htmlrtf0\r\n{\\*\\htmltag72 ${inRich(part)}}`
    return `\r\n{\\*\\htmltag148 ${inRich(part)}}`
  })
  return `{\\rtf1\\ansi\\ansicpg1252\\fromhtml1 \\fbidis \\deff0{\\fonttbl\r\n{\\f0\\fswiss\\fcharset0 Arial;}\r\n{\\f1\\fmodern Courier New;}}\r\n{\\colortbl\\red0\\green0\\blue0;\\red0\\green0\\blue255;}\r\n\\uc1\\pard\\plain\\deftab360 \\f0\\fs24 ${parts.join('')}}`
}

/** What somebody has written in Outlook with "Rich Text" switched on. `\r\n` in it is no end of a line. */
export const richText = (body: string, { fonts = '', colours = '' } = {}): string =>
  `{\\rtf1\\ansi\\ansicpg1252\\deff0\\deflang1031{\\fonttbl{\\f0\\fswiss\\fcharset0 Calibri;}{\\f1\\fnil\\fcharset2 Symbol;}{\\f2\\fnil\\fcharset2 Wingdings;}${fonts}}\r\n{\\colortbl ;\\red0\\green0\\blue0;\\red255\\green255\\blue255;\\red31\\green73\\blue125;${colours}}\r\n{\\*\\generator Riched20 16.0.17000}\\viewkind4\\uc1 \r\n\\pard\\cf1\\f0\\fs22 ${body}}\r\n\0`
