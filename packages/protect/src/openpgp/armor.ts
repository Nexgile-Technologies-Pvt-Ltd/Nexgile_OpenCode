/** OpenPGP as text: base64 between two lines that say what it is (RFC 9580, section 6). */
import { fromText, toText, viewOf } from '../encode.ts'
import { broken, ByteReader } from './bytes.ts'

export type ArmorKind = 'MESSAGE' | 'SIGNATURE' | 'PUBLIC KEY BLOCK' | 'PRIVATE KEY BLOCK'

/** Old programs want this sum. It protects against nothing. */
function sumOf(bytes: Uint8Array): Uint8Array {
  let sum = 0xb704ce
  for (const byte of bytes) {
    sum ^= byte << 16
    for (let bit = 0; bit < 8; bit++) sum = (sum & 0x800000) !== 0 ? ((sum << 1) ^ 0x1864cfb) & 0xffffff : sum << 1
  }
  return new Uint8Array([sum >> 16, (sum >> 8) & 0xff, sum & 0xff])
}

export const armored = (bytes: Uint8Array, kind: ArmorKind): string =>
  `-----BEGIN PGP ${kind}-----\n\n${toText(bytes, 'base64').replace(/.{1,64}/g, '$&\n')}=${toText(sumOf(bytes), 'base64')}\n-----END PGP ${kind}-----\n`

const BEGIN = /^-----BEGIN PGP ([A-Z ]{1,40})-----[ \t]*$/
const END = /^-----END PGP [A-Z ]{1,40}-----[ \t]*$/

/** Every block of a text: a file of keys can have several. Empty: there is none. */
export function blocksOf(text: string): Array<{ kind: string; bytes: Uint8Array }> {
  const found: Array<{ kind: string; bytes: Uint8Array }> = []
  let kind: string | null = null
  let isHead = false
  let letters: string[] = []
  for (const line of text.split(/\r?\n/)) {
    if (kind === null) {
      kind = BEGIN.exec(line.trim())?.[1] ?? null
      isHead = true
      letters = []
    } else if (END.test(line.trim())) {
      const bytes = fromText(letters.join(''), 'base64')
      if (bytes === null) throw broken()
      found.push({ kind, bytes })
      kind = null
    } else if (isHead) {
      // lines such as "Version: …", until an empty one. Some programs leave that one out
      if (line.trim() === '') isHead = false
      else if (!line.includes(': ')) {
        isHead = false
        letters.push(line)
      }
    } else if (!/^=[A-Za-z0-9+/]{4}\s*$/.test(line)) letters.push(line)
  }
  if (kind !== null) throw broken()
  return found
}

/** The bytes of a message, whether it came as bytes or as text. */
export async function* withoutArmor(source: AsyncIterable<Uint8Array>): AsyncGenerator<Uint8Array> {
  const reader = new ByteReader(source)
  // the first byte of a packet has its highest bit set, and no letter has
  const first = await reader.peek()
  if (first === null || first >= 0x80) return yield* reader.all()
  let state: 'before' | 'head' | 'letters' | 'over' = 'before'
  let line = ''
  let letters = ''
  const decode = (text: string): Uint8Array => fromText(text, 'base64') ?? fail()
  for await (const piece of reader.all()) {
    const lines = (line + viewOf(piece).toString('latin1')).split('\n')
    line = lines.pop()!
    // nobody writes such a line
    if (line.length > 100_000) throw broken()
    for (const one of lines) take(one.trim())
    const whole = letters.length - (letters.length % 4)
    if (whole > 0 && letters.indexOf('=') === -1) {
      yield decode(letters.slice(0, whole))
      letters = letters.slice(whole)
    }
  }
  take(line.trim())
  if ((state as string) !== 'over') throw broken()
  if (letters !== '') yield decode(letters)

  function take(one: string): void {
    if (state === 'before') {
      if (BEGIN.test(one)) state = 'head'
    } else if (state === 'over') return
    else if (END.test(one)) state = 'over'
    else if (state === 'head' && (one === '' || one.includes(': '))) state = one === '' ? 'letters' : 'head'
    else if (!/^=[A-Za-z0-9+/]{4}$/.test(one)) {
      state = 'letters'
      letters += one
    }
  }
}
const fail = (): never => {
  throw broken()
}

const SIGNED = /^-----BEGIN PGP SIGNED MESSAGE-----[ \t]*\r?\n/m
/** A letter that people can read, with its signature below. Null: it is none. */
export function signedLetter(text: string): { text: string; signature: Uint8Array } | null {
  const begin = SIGNED.exec(text)
  if (!begin) return null
  const rest = text.slice(begin.index + begin[0].length)
  const head = /^(?:[^\r\n]+\r?\n)*\r?\n/.exec(rest)
  const end = rest.search(/^-----BEGIN PGP SIGNATURE-----/m)
  if (!head || end < head[0].length) throw broken()
  const [signature] = blocksOf(rest.slice(end))
  if (!signature) throw broken()
  const lines = rest.slice(head[0].length, end).split(/\r?\n/)
  // the line break before the signature is none of the text
  lines.pop()
  return { text: lines.map((line) => line.replace(/^- /, '').replace(/[ \t]+$/, '')).join('\n'), signature: signature.bytes }
}
