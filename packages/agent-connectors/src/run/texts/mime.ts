/**
 * A mail as it goes over the net (RFC 5322 and 2045), for the services that give one in no other form, such as Microsoft 365 for a signed one. It is read
 * once from its beginning to its end, whatever its sender has written.
 */
import { bytesOfBase64 } from '../files.ts'

/** One part of a mail, with what is in it. */
export interface MimePart {
  /** `text/plain`, in small letters. */
  type: string
  /** The whole line, with its alphabet. */
  line: string
  name: string | null
  isInline: boolean
  /** Its `Content-ID`, by which a page names it (RFC 2392). */
  id: string | null
  bytes: Uint8Array
  parts: MimePart[]
}

/** Deeper and more than anybody sends. */
const MOST_DEEP = 20
const MOST_PARTS = 500

export function partsOf(bytes: Uint8Array): MimePart {
  let left = MOST_PARTS
  const read = (text: string, depth: number): MimePart => {
    left--
    // the head ends with an empty line, and a part can have none
    const end = /^\r?\n|\r?\n\r?\n/.exec(text)
    const head = headOf(end ? text.slice(0, end.index) : text)
    const body = end ? text.slice(end.index + end[0].length) : ''
    const line = head.get('content-type') ?? 'text/plain'
    const type = line.split(';')[0]!.trim().toLowerCase()
    const place = head.get('content-disposition') ?? ''
    const part = { type, line, name: named(place, 'filename') ?? named(line, 'name'), isInline: /^\s*inline/i.test(place), id: head.get('content-id') ?? null }
    const border = named(line, 'boundary')
    if (type.startsWith('multipart/') && border !== null && depth < MOST_DEEP) return { ...part, bytes: new Uint8Array(), parts: between(body, border).flatMap((one) => (left > 0 ? [read(one, depth + 1)] : [])) }
    return { ...part, bytes: decoded(body, (head.get('content-transfer-encoding') ?? '').trim().toLowerCase()), parts: [] }
  }
  return read(signsOf(bytes), 0)
}

/** Its parts one after the other, those with parts in them left out. */
export const everyPart = (part: MimePart): MimePart[] => (part.parts.length > 0 ? part.parts.flatMap(everyPart) : [part])

const AT_ONCE = 8_192
/** One sign for each byte, so nothing is lost before somebody knows the alphabet. */
function signsOf(bytes: Uint8Array): string {
  const all: string[] = []
  for (let at = 0; at < bytes.length; at += AT_ONCE) all.push(String.fromCharCode(...bytes.subarray(at, at + AT_ONCE)))
  return all.join('')
}
function bytesOf(signs: string): Uint8Array {
  const bytes = new Uint8Array(signs.length)
  for (let at = 0; at < signs.length; at++) bytes[at] = signs.charCodeAt(at)
  return bytes
}

/** The lines of its head by their names in small letters, and what comes behind the head. Without a head all of it is a body. */
export function headAndBody(bytes: Uint8Array): { head: Map<string, string>; body: string } {
  const text = signsOf(bytes)
  const end = /\r?\n\r?\n/.exec(text)
  return { head: headOf(end ? text.slice(0, end.index) : text), body: end ? text.slice(end.index + end[0].length) : '' }
}

/** The lines of a head by their names. A line that begins with a space goes on with the one before. */
export function headOf(text: string): Map<string, string> {
  const head = new Map<string, string>()
  let last: string | null = null
  for (const line of text.split(/\r?\n/)) {
    if (/^[ \t]/.test(line) && last !== null) head.set(last, `${head.get(last)} ${line.trim()}`)
    else {
      const at = line.indexOf(':')
      last = at > 0 ? line.slice(0, at).trim().toLowerCase() : null
      if (last !== null) head.set(last, line.slice(at + 1).trim())
    }
  }
  return head
}

/** What a line says for a name: `name="a.pdf"`, or `filename*=utf-8''%C3%A4.pdf`. */
function named(line: string, name: string): string | null {
  const inUtf8 = new RegExp(`;\\s*${name}\\*\\s*=\\s*[\\w-]*'[\\w-]*'([^;\\s]+)`, 'i').exec(line)?.[1]
  if (inUtf8 !== undefined) {
    try {
      return decodeURIComponent(inUtf8)
    } catch {
      // the plain name may stand beside it
    }
  }
  const found = new RegExp(`;\\s*${name}\\s*=\\s*(?:"([^"]*)"|([^;\\s]+))`, 'i').exec(line)
  return found ? wordsIn(found[1] ?? found[2]!) : null
}

/** `=?utf-8?B?…?=` as somebody reads it. */
const wordsIn = (text: string): string => text.replace(/=\?([\w-]{1,40})\?([bq])\?([^?\s]*)\?=/gi, (all, alphabet: string, form: string, signs: string) => {
  try {
    return textFrom(form.toLowerCase() === 'b' ? bytesOfBase64(signs) : quoted(signs.replaceAll('_', ' ')), `charset=${alphabet}`)
  } catch {
    return all
  }
})

/** What stands between the borders. What comes before the first one and after the last one is no part. */
function between(text: string, border: string): string[] {
  const parts: string[] = []
  const line = `--${border}`
  let begin = -1
  for (let at = 0; at < text.length; ) {
    const found = text.indexOf(line, at)
    if (found < 0) break
    at = found + line.length
    if (found > 0 && text[found - 1] !== '\n') continue
    if (begin >= 0) parts.push(text.slice(begin, text[found - 2] === '\r' ? found - 2 : found - 1))
    if (text.startsWith('--', at)) return parts
    const end = text.indexOf('\n', at)
    if (end < 0) return parts
    begin = end + 1
    // the next border can follow at once, and begins behind the end of a line
    at = end
  }
  // the last border is missing when the mail was cut off
  if (begin >= 0) parts.push(text.slice(begin))
  return parts
}

function decoded(body: string, form: string): Uint8Array {
  if (form === 'quoted-printable') return quoted(body)
  if (form !== 'base64') return bytesOf(body)
  const signs = body.replace(/[^A-Za-z0-9+/]+/g, '')
  // one sign alone at the end is no byte
  const whole = signs.length % 4 === 1 ? signs.slice(0, -1) : signs
  return bytesOfBase64(whole.padEnd(Math.ceil(whole.length / 4) * 4, '='))
}
const quoted = (text: string): Uint8Array => bytesOf(text.replace(/=(?:\r?\n|([\dA-Fa-f]{2}))/g, (_, sign: string | undefined) => (sign === undefined ? '' : String.fromCharCode(Number.parseInt(sign, 16)))))

/** The text of a part. A service may have written it anew in UTF-8 while its head still names the old alphabet. */
export function textFrom(bytes: Uint8Array, type: string | undefined): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    const named = /charset\s*=\s*"?([\w.:-]+)/i.exec(type ?? '')?.[1] ?? 'windows-1252'
    try {
      return new TextDecoder(named as 'utf-8').decode(bytes)
    } catch {
      return new TextDecoder('windows-1252').decode(bytes)
    }
  }
}
