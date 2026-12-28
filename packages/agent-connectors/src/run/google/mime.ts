/**
 * A mail as Gmail takes it (RFC 5322, and RFC 2045 to 2049): the head in signs of ASCII, and every part in Base64, so no line is too long and no
 * text can end its part.
 */
import { BadInput } from '../../calls/fill.ts'

export interface NewMail {
  to: readonly string[]
  cc: readonly string[]
  bcc: readonly string[]
  subject: string
  text: string
  /** More lines of the head, such as `In-Reply-To`. */
  head?: ReadonlyArray<readonly [name: string, value: string]>
  files: ReadonlyArray<{ name: string; type: string; bytes: Uint8Array }>
}

const encoder = new TextEncoder()

/** `line`: what stands between two parts. It is the same for the same mail, and has a sign in it that Base64 does not have. */
export function mailOf({ to, cc, bcc, subject, text, head = [], files }: NewMail, line: string): Uint8Array {
  const words: Uint8Array[] = [encoder.encode('Content-Type: text/plain; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n'), inBase64(encoder.encode(text.replace(/\r\n?|\n/g, '\r\n')))]
  const lines = [
    ...([['To', to], ['Cc', cc], ['Bcc', bcc]] as const).flatMap(([name, all]) => (all.length === 0 ? [] : [`${name}: ${all.join(',\r\n ')}`])),
    `Subject: ${inWords(subject)}`,
    ...head.map(([name, value]) => `${name}: ${oneLine(value)}`),
    'MIME-Version: 1.0',
  ]
  if (files.length === 0) return joined([encoder.encode(`${lines.join('\r\n')}\r\n`), ...words])
  const parts = files.flatMap(({ name, type, bytes }) => [encoder.encode(`\r\n--${line}\r\nContent-Type: ${typeOf(type)}\r\nContent-Transfer-Encoding: base64\r\nContent-Disposition: ${attached(name)}\r\n\r\n`), inBase64(bytes)])
  return joined([encoder.encode(`${lines.join('\r\n')}\r\nContent-Type: multipart/mixed; boundary="${line}"\r\n\r\n--${line}\r\n`), ...words, ...parts, encoder.encode(`\r\n--${line}--\r\n`)])
}

/** A description in JSON and what it describes, in one body (https://developers.google.com/workspace/gmail/api/guides/uploads#multipart). */
export const describedMail = (about: string, mail: Uint8Array, line: string): Uint8Array =>
  joined([encoder.encode(`--${line}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${about}\r\n--${line}\r\nContent-Type: message/rfc822\r\n\r\n`), mail, encoder.encode(`\r\n--${line}--\r\n`)])

/** Whoever writes a line break into a subject wants another line in the head of the mail. */
const oneLine = (text: string): string => text.replace(/[\r\n\0]+\s*/g, ' ').trim()
const typeOf = (type: string): string => (/^[\w.+-]+\/[\w.+-]+$/.test(type) ? type : 'application/octet-stream')

/** Signs beyond ASCII as `=?UTF-8?B?…?=`, so short that a line of the head has at most 76 signs, and never with half a letter in it (RFC 2047). */
export function inWords(text: string): string {
  const line = oneLine(text)
  // a line of a head has at most 998 signs, and `=?` would be read as a word that is none
  if (/^[ -~]*$/.test(line) && !line.includes('=?') && line.length <= 900) return line
  const words: string[] = []
  let part = ''
  for (const sign of line) {
    if (encoder.encode(part + sign).length > 36) {
      words.push(part)
      part = ''
    }
    part += sign
  }
  words.push(part)
  return words.map((one) => `=?UTF-8?B?${base64Of(encoder.encode(one))}?=`).join('\r\n ')
}

/** The name of a file: signs of ASCII as they are, and others in parts that each fit into a line and never end inside a letter (RFC 2231). */
function attached(name: string): string {
  const whole = oneLine(name).replace(/[/\\]/g, '_').toWellFormed() || 'file'
  if (/^[ !#-~]{1,200}$/.test(whole)) return `attachment; filename="${whole}"`
  const parts = ['']
  for (const sign of whole) {
    const written = encodeURIComponent(sign).replace(/['()*!]/g, (one) => `%${one.charCodeAt(0).toString(16).toUpperCase()}`)
    if (parts.at(-1)!.length + written.length > 54) parts.push('')
    parts[parts.length - 1] += written
  }
  return ['attachment', ...parts.map((part, at) => ` filename*${at}*=${at === 0 ? "UTF-8''" : ''}${part}`)].join(';\r\n')
}

const SIGNS = encoder.encode('ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/')
/** Lines of 76 signs, each with its end. */
export function inBase64(bytes: Uint8Array): Uint8Array {
  const made = new Uint8Array(Math.ceil(bytes.length / 57) * 2 + Math.ceil(bytes.length / 3) * 4)
  let to = 0
  for (let from = 0; from < bytes.length; from += 57) {
    const end = Math.min(from + 57, bytes.length)
    for (let at = from; at < end; at += 3) {
      const [a, b, c] = [bytes[at]!, at + 1 < end ? bytes[at + 1]! : null, at + 2 < end ? bytes[at + 2]! : null]
      made[to++] = SIGNS[a >> 2]!
      made[to++] = SIGNS[((a & 3) << 4) | ((b ?? 0) >> 4)]!
      made[to++] = b === null ? 61 : SIGNS[((b & 15) << 2) | ((c ?? 0) >> 6)]!
      made[to++] = c === null ? 61 : SIGNS[c & 63]!
    }
    made[to++] = 13
    made[to++] = 10
  }
  return made
}
const base64Of = (bytes: Uint8Array): string => btoa(String.fromCharCode(...bytes))

/** Both alphabets, with and without the signs at the end. */
export function fromBase64(text: string): Uint8Array {
  let signs: string
  try {
    signs = atob(text.replaceAll('-', '+').replaceAll('_', '/').replace(/\s+/g, ''))
  } catch {
    throw new TypeError('This is no Base64.')
  }
  const bytes = new Uint8Array(signs.length)
  for (let at = 0; at < signs.length; at++) bytes[at] = signs.charCodeAt(at)
  return bytes
}

export function joined(parts: readonly Uint8Array[]): Uint8Array {
  const all = new Uint8Array(parts.reduce((sum, { length }) => sum + length, 0))
  let at = 0
  for (const part of parts) {
    all.set(part, at)
    at += part.length
  }
  return all
}

/** The addresses in a line of a head: `"Mia Member" <mia@acme.test>, ben@acme.test`. */
export function peopleIn(line: string | undefined): Array<{ name: string | null; mail: string }> {
  const parts = (line ?? '').match(/(?:"(?:[^"\\]|\\.)*"|<[^>]*>|\([^)]*\)|[^,"<(])+/g) ?? []
  return parts.flatMap((part) => {
    const inside = /<\s*([^<>\s]+@[^<>\s]+)\s*>/.exec(part)
    const mail = inside?.[1] ?? /[^\s<>(),;:"]+@[^\s<>(),;:"]+/.exec(part.replace(/"(?:[^"\\]|\\.)*"/g, ''))?.[0]
    if (mail === undefined) return []
    const name = inside ? part.slice(0, inside.index).trim().replace(/^"|"$/g, '').replace(/\\(.)/g, '$1').trim() : ''
    return [{ name: name === '' ? null : name, mail }]
  })
}

/** The text of a part. Gmail may have written it anew in UTF-8 while its head still names the old alphabet. */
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

const SIGN_NAMES: Readonly<Record<string, string>> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', auml: 'ä', ouml: 'ö', uuml: 'ü', Auml: 'Ä', Ouml: 'Ö', Uuml: 'Ü', szlig: 'ß', euro: '€', ndash: '–', mdash: '—', hellip: '…', laquo: '«', raquo: '»', bdquo: '„', ldquo: '“', rdquo: '”', lsquo: '‘', rsquo: '’', copy: '©', reg: '®' }
export const withoutNames = (text: string): string => text.replace(/&(#x[\da-f]{1,6}|#\d{1,7}|\w{2,8});/gi, (all, name: string) => {
  if (!name.startsWith('#')) return Object.hasOwn(SIGN_NAMES, name) ? SIGN_NAMES[name]! : all
  const code = /^#x/i.test(name) ? Number.parseInt(name.slice(2), 16) : Number(name.slice(1))
  return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : all
})
/** What a person reads on the page. Links keep where they lead, because a page can show another address than the one behind it. */
export function textOfPage(html: string): string {
  const bare = html
    .replace(/<!--[\s\S]*?(?:-->|$)/g, '')
    .replace(/<(style|script|head|title)\b[\s\S]*?(?:<\/\1\s*>|$)/gi, '')
    .replace(/<a\b[^>]*?\bhref\s*=\s*(?:"([^"]*)"|'([^']*)')[^>]*>([\s\S]*?)<\/a\s*>/gi, (_, one: string | undefined, other: string | undefined, words: string) => {
      const to = (one ?? other ?? '').trim()
      const shown = words.replace(/<[^>]*>/g, '').trim()
      return /^https?:/i.test(to) && withoutNames(to) !== withoutNames(shown) ? `${words} (${to})` : words
    })
    .replace(/[ \t\r\n]+/g, ' ')
    .replace(/<br\s*\/?>|<\/(?:p|div|tr|li|h\d|blockquote|table)\s*>/gi, '\n')
    .replace(/<\/t[dh]\s*>/gi, '\t')
    .replace(/<[^>]*>/g, '')
  return withoutNames(bare).replace(/[ \t]*\n[ \t]*/g, '\n').replace(/\n{3,}/g, '\n\n').trim()
}
