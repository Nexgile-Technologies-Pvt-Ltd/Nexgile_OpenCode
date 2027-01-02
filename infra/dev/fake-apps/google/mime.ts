/**
 * Mails as text (RFC 5322 and MIME) for the made-up Gmail (BAS-3, #1982), and the calls and answers that Google packs into one
 * body with several parts.
 *
 * The parser takes what mail programs write: folded headers, encoded words, quoted-printable and base64, character sets, parts
 * in parts. What is broken is kept as it is and never thrown away.
 */
import { randomBytes } from 'node:crypto'

export interface Header { name: string; value: string }
export interface Part {
  /** `0`, `1`, `1.2`; empty for the whole mail. */
  id: string
  type: string
  /** Parameters of the content type, such as `charset`. */
  with: Record<string, string>
  filename: string
  headers: Header[]
  /** Decoded. */
  bytes: Uint8Array
  parts: Part[]
}

const latin = (bytes: Uint8Array) => Buffer.from(bytes).toString('latin1')
export const headerOf = (part: Pick<Part, 'headers'>, name: string): string | undefined => part.headers.find(h => h.name.toLowerCase() === name.toLowerCase())?.value

function decodeText(bytes: Uint8Array, charset: string | undefined): string {
  try {
    return new TextDecoder((charset ?? 'utf-8') as 'utf-8').decode(bytes)
  } catch {
    return new TextDecoder('utf-8').decode(bytes)
  }
}
const quoted = (text: string): Buffer => Buffer.from(text.replace(/[ \t]+(?=\r?\n|$)/g, '').replace(/=\r?\n/g, '').replace(/=([0-9A-Fa-f]{2})/g, (_, hex: string) => String.fromCharCode(Number.parseInt(hex, 16))), 'latin1')

/** `=?utf-8?B?…?=` and `=?utf-8?Q?…?=` (RFC 2047). The blank between two of them does not count. */
export const wordsOf = (value: string): string =>
  value.replace(/(\?=)\s+(?==\?)/g, '$1').replace(/=\?([^?*]+)(?:\*[^?]*)?\?([BbQq])\?([^?]*)\?=/g, (whole, charset: string, way: string, text: string) => {
    try {
      return decodeText(way.toUpperCase() === 'B' ? Buffer.from(text, 'base64') : quoted(text.replaceAll('_', ' ')), charset)
    } catch {
      return whole
    }
  })
export const encodedWord = (text: string): string => (/^[\x20-\x7e]*$/.test(text) ? text : text.match(/.{1,12}/gsu)!.map(piece => `=?UTF-8?B?${Buffer.from(piece).toString('base64')}?=`).join(' '))

/** `text/plain; charset="utf-8"; filename*=utf-8''R%C3%A4%20.pdf` (RFC 2045 and 2231). */
export function valueOf(header: string | undefined): { value: string; with: Record<string, string> } {
  const [value = '', ...rest] = (header ?? '').match(/(?:[^;"]|"(?:\\.|[^"\\])*")+/g) ?? []
  const given: Record<string, string> = {}
  const pieces: Record<string, string[]> = {}
  for (const piece of rest) {
    const cut = piece.indexOf('=')
    if (cut < 0) continue
    const name = piece.slice(0, cut).trim().toLowerCase()
    const text = piece.slice(cut + 1).trim().replace(/^"([\s\S]*)"$/, '$1').replace(/\\(.)/g, '$1')
    const [, base, , star] = /^([^*]+)(\*\d+)?(\*)?$/.exec(name) ?? []
    if (base === undefined) continue
    let plain = text
    if (star) {
      const [, charset, encoded] = /^([^']*)'[^']*'([\s\S]*)$/.exec(text) ?? [null, 'utf-8', text]
      plain = decodeText(Buffer.from(encoded!.replace(/%([0-9A-Fa-f]{2})/g, (_, hex: string) => String.fromCharCode(Number.parseInt(hex, 16))), 'latin1'), charset || 'utf-8')
    }
    ;(pieces[base] ??= []).push(plain)
    given[base] = star || name.includes('*') ? pieces[base]!.join('') : (given[base] ?? wordsOf(text))
  }
  return { value: value.trim().toLowerCase(), with: given }
}

/** The headers and where the body begins. */
function headOf(text: string): { headers: Header[]; body: string } {
  const blank = /^\r?\n|\r?\n\r?\n/.exec(text)
  const head = blank ? text.slice(0, blank.index) : text
  const headers = head.replace(/\r?\n(?=[ \t])/g, '').split(/\r?\n/).flatMap(line => {
    const cut = line.indexOf(':')
    return cut > 0 ? [{ name: line.slice(0, cut).trim(), value: line.slice(cut + 1).trim() }] : []
  })
  return { headers, body: blank ? text.slice(blank.index + blank[0].length) : '' }
}
/** The parts between the lines of a boundary. */
function piecesOf(body: string, boundary: string): string[] {
  const line = new RegExp(`(?:^|\\r?\\n)--${boundary.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(--)?[ \\t]*(?=\\r?\\n|$)`, 'g')
  const marks = [...body.matchAll(line)]
  return marks.flatMap((mark, i) => (mark[1] ? [] : [body.slice(mark.index + mark[0].length, marks[i + 1]?.index).replace(/^\r?\n/, '')]))
}

/** A mail or one of its parts. */
export function readMail(bytes: Uint8Array | string, id = ''): Part {
  const { headers: raw, body } = headOf(typeof bytes === 'string' ? bytes : latin(bytes))
  // Header fields may be written in UTF-8 as they are (RFC 6532)
  const headers = raw.map(h => ({ name: h.name, value: wordsOf(/[\x80-\xff]/.test(h.value) ? Buffer.from(h.value, 'latin1').toString('utf8') : h.value) }))
  const plain = (name: string) => raw.find(h => h.name.toLowerCase() === name)?.value
  const type = valueOf(plain('content-type'))
  const placed = valueOf(plain('content-disposition'))
  const filename = placed.with.filename ?? type.with.name ?? ''
  const part: Part = { id, type: type.value || 'text/plain', with: type.with, filename, headers, bytes: new Uint8Array(), parts: [] }
  if (part.type.startsWith('multipart/') && type.with.boundary) {
    part.parts = piecesOf(body, type.with.boundary).map((piece, i) => readMail(piece, id === '' ? String(i) : `${id}.${i}`))
    return part
  }
  const way = (plain('content-transfer-encoding') ?? '').trim().toLowerCase()
  part.bytes = way === 'base64' ? Buffer.from(body, 'base64') : way === 'quoted-printable' ? quoted(body) : Buffer.from(body, 'latin1')
  return part
}
export const everyPart = (part: Part): Part[] => [part, ...part.parts.flatMap(everyPart)]
export const textOfPart = (part: Part): string => decodeText(part.bytes, part.with.charset)

/** `Mia Member <member@acme.test>, "Otto, Outside" <otto@northwind.test>`: null when one of them is no address. */
export function addressesOf(header: string | undefined): { name: string; mail: string }[] | null {
  const out: { name: string; mail: string }[] = []
  for (const piece of (header ?? '').match(/(?:[^,"]|"(?:\\.|[^"\\])*")+/g) ?? []) {
    const text = piece.trim()
    if (text === '') continue
    const [, name, mail] = /^([\s\S]*?)<([^<>]*)>$/.exec(text) ?? [null, '', text]
    if (!/^[^\s@<>()",;:\\]+@[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?$/.test(mail!.trim())) return null
    out.push({ name: name!.trim().replace(/^"([\s\S]*)"$/, '$1').replace(/\\(.)/g, '$1'), mail: mail!.trim() })
  }
  return out
}

export interface Written {
  headers: Header[]
  text?: string
  html?: string
  files?: readonly { name: string; type: string; bytes: Uint8Array; cid?: string }[]
  /** The body as it is, with a content type of its own, such as a signed one. */
  body?: { type: string; bytes: Uint8Array }
}
const folded = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64').replace(/.{76}(?=.)/g, '$&\r\n')
const textPart = (type: string, text: string) => `Content-Type: ${type}; charset="UTF-8"\r\nContent-Transfer-Encoding: base64\r\n\r\n${folded(Buffer.from(text))}`
function together(kind: string, parts: readonly string[]): string {
  const line = `made-up-${randomBytes(12).toString('hex')}`
  return `Content-Type: multipart/${kind}; boundary="${line}"\r\n\r\n--${line}\r\n${parts.join(`\r\n--${line}\r\n`)}\r\n--${line}--\r\n`
}
/** Writes a mail as a mail program does. */
export function writeMail(mail: Written): Buffer {
  const head = [...mail.headers, { name: 'MIME-Version', value: '1.0' }].map(h => `${h.name}: ${encodedAddress(h)}\r\n`).join('')
  if (mail.body) return Buffer.concat([Buffer.from(`${head}Content-Type: ${mail.body.type}\r\n\r\n`), mail.body.bytes])
  const texts = [...(mail.text === undefined && mail.html !== undefined ? [] : [textPart('text/plain', mail.text ?? '')]), ...(mail.html === undefined ? [] : [textPart('text/html', mail.html)])]
  const fileParts = (isInline: boolean) => (mail.files ?? []).filter(f => (f.cid !== undefined) === isInline).map(f => {
    const name = /^[\x20-\x7e]*$/.test(f.name) ? `filename="${f.name.replace(/["\\]/g, '\\$&')}"` : `filename*=UTF-8''${encodeURIComponent(f.name)}`
    return `Content-Type: ${f.type}\r\nContent-Disposition: ${isInline ? 'inline' : 'attachment'}; ${name}\r\n${isInline ? `Content-ID: <${f.cid}>\r\n` : ''}Content-Transfer-Encoding: base64\r\n\r\n${folded(f.bytes)}`
  })
  // as Gmail writes it: the page and its pictures together, and the files beside them
  const [inText, files] = [fileParts(true), fileParts(false)]
  const words = texts.length > 1 ? together('alternative', texts) : texts[0]!
  const content = inText.length > 0 ? together('related', [words, ...inText]) : words
  return Buffer.from(head + (files.length > 0 ? together('mixed', [content, ...files]) : content))
}
/** In a list of addresses only the names are encoded. */
const encodedAddress = (h: Header): string =>
  /^(from|to|cc|bcc|reply-to|sender)$/i.test(h.name) ? h.value.replace(/(?:"[^"]*"|[^<,"]+)(?=\s*<)/g, name => (/^[\x20-\x7e]*$/.test(name) ? name : `${encodedWord(name.trim().replace(/^"|"$/g, ''))} `)) : encodedWord(h.value)

/** The parts of a body such as `multipart/related`: Drive takes a description and the file in one, and a batch holds whole calls. */
export function partsIn(type: string | undefined, body: Uint8Array): { headers: Record<string, string>; type: string; bytes: Buffer }[] | null {
  const read = valueOf(type)
  if (!read.value.startsWith('multipart/') || !read.with.boundary) return null
  const pieces = piecesOf(latin(body), read.with.boundary)
  return pieces.map(piece => {
    const { headers, body } = headOf(piece)
    const named = Object.fromEntries(headers.map(h => [h.name.toLowerCase(), h.value]))
    return { headers: named, type: valueOf(named['content-type']).value, bytes: (named['content-transfer-encoding'] ?? '').toLowerCase() === 'base64' ? Buffer.from(body, 'base64') : Buffer.from(body, 'latin1') }
  })
}
