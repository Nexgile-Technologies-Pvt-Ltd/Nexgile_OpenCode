/**
 * The spellings of a secret that a command may leave behind (MCH-3): as it is, in JSON, HTML or an address, in base64 (three
 * alignments, both alphabets, twice), in hexadecimal, as UTF-16, backwards, and in two halves, because a base64 text is
 * often broken into lines. `BytesFinder` looks for all of them in one pass.
 */

export interface SecretToFind {
  name: string
  value: string
}

export interface Needle {
  /** The index in the list of secrets. */
  secret: number
  form: string
  bytes: Uint8Array
}

/** Shorter pieces than this of an encoded secret are in too many files that have nothing to do with it. */
const PIECE = 16

const entropy = (text: string): number => {
  const counts = new Map<string, number>()
  for (const c of text) counts.set(c, (counts.get(c) ?? 0) + 1)
  let bits = 0
  for (const n of counts.values()) bits -= (n / text.length) * Math.log2(n / text.length)
  return bits
}

/**
 * What has to be found of a value: the value; of one with several lines (a key file, a JSON of a service account) those lines
 * that only it can have, or its longest one.
 */
export function partsOf(value: string): string[] {
  const text = value.trim()
  if (!text.includes('\n')) return [text]
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l.length >= PIECE && !l.startsWith('-----'))
  const own = lines.filter((l) => entropy(l) >= 4)
  if (own.length > 0) return [...new Set(own)].slice(0, 200)
  const longest = lines.sort((a, b) => b.length - a.length)[0]
  return longest ? [longest] : [text]
}

/** The base64 of a value that stands anywhere in a longer text, without the characters that its neighbours change. */
function base64Inside(bytes: Buffer): string[] {
  return [0, 1, 2].map((before) =>
    Buffer.concat([Buffer.alloc(before), bytes]).toString('base64').slice(Math.ceil((before * 8) / 6), Math.floor(((before + bytes.length) * 8) / 6)))
}

/** The whole piece, and each half when a half says enough by itself. */
function halves(text: string): string[] {
  if (text.length < PIECE * 2) return [text]
  const middle = Math.floor(text.length / 2)
  return [text, text.slice(0, middle), text.slice(middle)].filter((t) => t.length >= PIECE)
}

export function needlesOf(secrets: readonly SecretToFind[]): Needle[] {
  const seen = new Set<string>()
  const needles: Needle[] = []
  const add = (secret: number, form: string, bytes: Uint8Array) => {
    if (bytes.length < 8) return
    const key = Buffer.from(bytes).toString('latin1')
    if (seen.has(key)) return
    seen.add(key)
    needles.push({ secret, form, bytes })
  }
  secrets.forEach(({ value }, secret) => {
    // It would be in every file: the build does not take such a secret (ENVIRONMENT_BUILD_LIMITS.secretChars)
    if (Buffer.byteLength(value.trim()) < 8) return
    const text = (form: string, t: string) => add(secret, form, Buffer.from(t, 'utf8'))
    for (const part of partsOf(value)) {
      const bytes = Buffer.from(part, 'utf8')
      text('plain', part)
      // Two halves of a random text are still random; of a sentence they are ordinary words
      if (entropy(part) >= 3.5) for (const half of halves(part)) text('plain', half)
      text('json', JSON.stringify(part).slice(1, -1))
      text('html', part.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;'))
      try {
        const url = encodeURIComponent(part)
        text('address', url)
        text('address', url.replace(/%[0-9A-F]{2}/g, (m) => m.toLowerCase()))
      } catch {
        // half of a surrogate pair: no address holds it
      }
      text('backwards', [...part].reverse().join(''))
      const utf16 = Buffer.from(part, 'utf16le')
      add(secret, 'utf16', utf16)
      add(secret, 'utf16', Buffer.from(utf16).swap16())
      const hex = bytes.toString('hex')
      for (const half of halves(hex)) {
        text('hex', half)
        text('hex', half.toUpperCase())
      }
      // `xxd` and `hexdump -C` print pairs with spaces
      text('hex', hex.replace(/(..)(?=.)/g, '$1 ').slice(0, 23))
      text('hex', hex.replace(/(....)(?=.)/g, '$1 ').slice(0, 24))
      for (const once of base64Inside(bytes)) {
        for (const half of halves(once)) {
          text('base64', half)
          text('base64', half.replaceAll('+', '-').replaceAll('/', '_'))
        }
        for (const twice of base64Inside(Buffer.from(once.slice(1, -1), 'latin1'))) if (twice.length >= PIECE) text('base64 twice', twice)
      }
    }
  })
  return needles
}

/** Finds any of many byte strings in one pass (Wu and Manber): most of the text is stepped over. */
export class BytesFinder {
  /** The longest needle: how much of a piece has to be looked at again with the next one. */
  readonly overlap: number
  private readonly m: number
  private readonly shift: Uint8Array
  private readonly buckets = new Map<number, Needle[]>()

  constructor(readonly needles: readonly Needle[]) {
    this.m = Math.min(255, ...needles.map((n) => n.bytes.length))
    this.overlap = Math.max(1, ...needles.map((n) => n.bytes.length)) - 1
    this.shift = new Uint8Array(65_536).fill(Math.max(1, this.m - 1))
    for (const needle of needles) {
      for (let j = 1; j < this.m; j++) {
        const block = needle.bytes[j - 1]! | (needle.bytes[j]! << 8)
        this.shift[block] = Math.min(this.shift[block]!, this.m - 1 - j)
        if (j === this.m - 1) this.buckets.set(block, [...(this.buckets.get(block) ?? []), needle])
      }
    }
  }

  /** The first needle in `data`, or null. */
  find(data: Uint8Array): Needle | null {
    if (this.needles.length === 0) return null
    const { m, shift } = this
    const n = data.length
    let i = m - 1
    while (i < n) {
      const block = data[i - 1]! | (data[i]! << 8)
      const by = shift[block]!
      if (by > 0) {
        i += by
        continue
      }
      const at = i - m + 1
      candidates: for (const needle of this.buckets.get(block) ?? []) {
        const { bytes } = needle
        if (at + bytes.length > n) continue
        for (let k = 0; k < bytes.length; k++) if (data[at + k] !== bytes[k]) continue candidates
        return needle
      }
      i++
    }
    return null
  }
}
