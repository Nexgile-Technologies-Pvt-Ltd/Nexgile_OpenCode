/** Bytes as text and back, strictly: a text in which one letter is another one is refused, also where a lenient reader would give the same bytes. */

import type { TextForm } from '@nexgile/agent-spec/protect'

export const utf8 = (text: string): Uint8Array => new TextEncoder().encode(text)
/** Null: these bytes are no text. */
export function asText(bytes: Uint8Array): string | null {
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
  } catch {
    return null
  }
}

export const viewOf = (bytes: Uint8Array): Buffer => Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
export const toText = (bytes: Uint8Array, form: TextForm): string => viewOf(bytes).toString(form)

const LETTERS: Readonly<Record<TextForm, RegExp>> = { base64: /^[A-Za-z0-9+/]*={0,2}$/, base64url: /^[A-Za-z0-9_-]*$/, hex: /^(?:[0-9a-fA-F]{2})*$/ }

/** Null: it is not written in this form. Line breaks and spaces do not count: many tools break the lines of base64. */
export function fromText(text: string, form: TextForm): Uint8Array | null {
  const plain = text.replace(/[\s\uFEFF]+/g, '')
  if (!LETTERS[form].test(plain)) return null
  const bytes = Buffer.from(plain, form)
  const again = bytes.toString(form)
  const isSame = form === 'hex' ? again === plain.toLowerCase() : again.replace(/=+$/, '') === plain.replace(/=+$/, '') && (form !== 'base64' || plain.length % 4 === 0 || !plain.includes('='))
  return isSame ? new Uint8Array(bytes) : null
}

export function joined(...parts: readonly Uint8Array[]): Uint8Array {
  const all = new Uint8Array(parts.reduce((sum, { length }) => sum + length, 0))
  let at = 0
  for (const part of parts) {
    all.set(part, at)
    at += part.length
  }
  return all
}

export const number = (value: number, bytes: 1 | 2 | 4 | 8): Uint8Array => {
  const all = new Uint8Array(bytes)
  for (let at = bytes - 1, rest = value; at >= 0; at--) {
    all[at] = rest % 256
    rest = Math.floor(rest / 256)
  }
  return all
}

export async function* once(bytes: Uint8Array): AsyncGenerator<Uint8Array> {
  if (bytes.length > 0) yield bytes
}

/** All of it at once. Null: there are more bytes than `most`. */
export async function collected(source: AsyncIterable<Uint8Array>, most = Number.POSITIVE_INFINITY): Promise<Uint8Array | null> {
  const parts: Uint8Array[] = []
  let size = 0
  for await (const part of source) {
    size += part.length
    if (size > most) return null
    parts.push(part)
  }
  return parts.length === 1 ? parts[0]! : joined(...parts)
}
